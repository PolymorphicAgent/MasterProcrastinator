// v1.1.2 (R1, the settle): a commit that follows a browser dialog (confirm, alert, prompt) doesn't read storage until 250 ms after
// the dialog closed. In Chromium and WebKit a write that another tab makes while a dialog is open reaches this page only after
// the dialog's task (WebKit: up to tens of milliseconds after it), so a read in the dialog's task, or in the next one, sees the
// old list with its old seal, matches it, and the commit overwrites the other tab's write with no warning. Firefox reads fresh.
//
// Each test: tab A runs a flow that asks something; in the dialog handler tab B (a second classic 1.1 page, not stale) makes a
// sealed write of its own (`storeWriteTasks`, as a 1.1 tab does), and the answer follows at once or about 300 ms later. The other
// tab's write must survive and the flow's own change must be applied. Under the mutation "the commit runs in the dialog's task"
// (SETTLE_MS = 0) every one of them fails in Chromium. The flows: delete, Clear completed, import (replace), the card's cross,
// the dialog's cross, save-as-new, the theme tile's delete and one theme save through its core.
//
// Import replaces the whole list by design, so what the other tab wrote can't survive it: that test pins when the commit reads
// instead (never within 250 ms of the dialog closing).
//
// Untestable here: the dialog's cross seeds a file record, and a Blob can't be stored in IndexedDB in Playwright's WebKit on Windows, so
// that test runs in the Chromium projects only. Only the delete tests are @smoke, so firefox and webkit run just those.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import { queuedIds } from './queue-support.js';
import { bootA, cardOf, openClassic, seedSealed, storedRaw, storedTasks, storedTitles, task, waitForLoaded } from './store-support.js';

guard(); // both pages are in the test's context

const THEMES = 'hw.mp_custom_themes_v1';
const LATER = 'Written by the other tab';

/**
 * Answer the dialogs of `page` (accept, or dismiss when `accept` is false). While the FIRST one is open, run `during()` (the other
 * tab's write), then wait `delay` ms (the write is then well before the answer, as in a user who takes her time) and answer.
 */
function answerDuring(page, during, { delay = 0, accept = true } = {}) {
  const seen = [];
  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() });
    if (seen.length === 1) {
      await during();
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  return seen;
}

/** A sealed write of tab B (the page's own store, as classic 1.1 writes): the stored list plus one task at the end. */
const bAppends = (b, title = LATER) => () => b.evaluate((text) => {
  const list = JSON.parse(localStorage.getItem('hw.tasks'));
  list.push({ id: 't_settle_b', title: text, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1 });
  storeWriteTasks(JSON.stringify(list));
}, title);

const sealMatches = async (page) => expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(await storedRaw(page)));

for (const delay of [0, 300]) {
  const when = delay ? `, answered ${delay} ms after the write` : '';

  test.describe(`the other tab writes while the dialog is open${when}`, () => {
    test(`delete: the other tab's task survives and the deleted one is gone @smoke`, async ({ page, context }) => {
      await bootA(page, [task('t_st_a', 'Alpha'), task('t_st_b', 'Beta'), task('t_st_c', 'Gamma')]);
      const b = await openClassic(context);
      const seen = answerDuring(page, bAppends(b), { delay });
      await cardOf(page, 'Beta').locator('.delete-btn').click();
      await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Gamma', LATER]);
      expect(seen.map((d) => d.message)).toEqual(['Delete this task?']);
      await sealMatches(page);
      await expect(page.locator('#todoList .todo-item .title')).toHaveText(['Alpha', 'Gamma', LATER]); // the tab shows the written list
      await expect(page.locator('body')).not.toHaveClass(/\bbusy\b/);
    });

    test(`Clear completed: the other tab's task survives and the completed ones are gone`, async ({ page, context }) => {
      await bootA(page, [task('t_st_a', 'Done one', { completed: true }), task('t_st_b', 'Open'), task('t_st_c', 'Done two', { completed: true })]);
      const b = await openClassic(context);
      answerDuring(page, bAppends(b), { delay });
      await page.locator('#clearCompletedBtn').click();
      await expect.poll(() => storedTitles(page)).toEqual(['Open', LATER]);
      await sealMatches(page);
    });

    test(`the card's cross: the other tab's task survives and the attachment is removed`, async ({ page, context }) => {
      const list = [task('t_st_a', 'Has a file', { attachments: [{ id: 'f_stx', name: 'x.txt', type: 'text/plain' }] }), task('t_st_b', 'Other')];
      await seedSealed(page, list, { files: [{ id: 'f_stx', name: 'x.txt', type: 'text/plain', text: 'hello' }] });
      await page.goto(CLASSIC_URL);
      await waitForLoaded(page);
      const b = await openClassic(context);
      const seen = answerDuring(page, bAppends(b), { delay });
      await page.locator('.attachment-pill .remove-attachment-btn').click();
      // the other tab's task is there from the start; the removal is the flow's own change
      await expect.poll(async () => (await storedTasks(page)).map((t) => [t.title, t.attachments.length])).toEqual([['Has a file', 0], ['Other', 0], [LATER, 0]]);
      expect(seen.map((d) => d.message)).toEqual(['Remove this attachment?']);
      // Changes on purpose in v1.1.3 (B8): nothing references the file now, so it is queued for deletion a day later (not deleted at once)
      expect(await queuedIds(page)).toEqual(['f_stx']);
      expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_stx']);
      await sealMatches(page);
    });

    // Changes on purpose in v1.1.4 (B9): the dialog's cross only stages the removal, so the flow this test aims at is Save: the other
    // tab's write that landed while the cross's confirm was open survives Save's commit, which waits out the settle after the confirm.
    test(`the dialog's cross, then Save: the other tab's task survives, the attachment is removed, the typed title is saved`, async ({ page, context }) => {
      const list = [task('t_st_a', 'Has a file', { attachments: [{ id: 'f_stx', name: 'x.txt', type: 'text/plain' }] }), task('t_st_b', 'Other')];
      await seedSealed(page, list, { files: [{ id: 'f_stx', name: 'x.txt', type: 'text/plain', text: 'hello' }] });
      await page.goto(CLASSIC_URL);
      await waitForLoaded(page);
      const b = await openClassic(context);
      await cardOf(page, 'Has a file').locator('.edit-btn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
      await page.fill('#titleInput', 'Typed before');
      const seen = answerDuring(page, bAppends(b), { delay });
      await page.locator('#attachmentPreview .remove-attachment-btn').click();
      expect(seen.map((d) => d.message)).toEqual(['Remove this attachment?']);
      // staged: the dialog stays open with the typed title, its preview shows no attachment any more, and nothing has been written yet
      await expect(page.locator('#itemDialog')).toBeVisible();
      await expect(page.locator('#titleInput')).toHaveValue('Typed before');
      await expect(page.locator('#attachmentPreview .remove-attachment-btn')).toHaveCount(0);
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      // the other tab's task is there from the start; the save is the flow's own change
      await expect.poll(async () => (await storedTasks(page)).map((t) => [t.title, t.attachments.length])).toEqual([['Typed before', 0], ['Other', 0], [LATER, 0]]);
      expect(await queuedIds(page)).toEqual(['f_stx']);
      await sealMatches(page);
    });

    test(`save-as-new: the other tab's task survives and so does the new task`, async ({ page, context }) => {
      await bootA(page, [task('t_st_a', 'Alpha'), task('t_st_b', 'Beta'), task('t_st_c', 'Gamma')]);
      const b = await openClassic(context);
      await cardOf(page, 'Beta').locator('.edit-btn').click();
      await expect(page.locator('#itemDialog')).toBeVisible();
      await page.fill('#titleInput', 'Beta typed'); // unsaved input: A takes in nothing meanwhile
      // B deletes Beta
      await b.evaluate(() => {
        storeWriteTasks(JSON.stringify(JSON.parse(localStorage.getItem('hw.tasks')).filter((t) => t.id !== 't_st_b')));
      });
      await expect.poll(() => storedTitles(page)).toEqual(['Alpha', 'Gamma']);
      const seen = answerDuring(page, bAppends(b), { delay });
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      await expect.poll(() => storedTitles(page)).toEqual(['Beta typed', 'Alpha', 'Gamma', LATER]);
      expect(seen.map((d) => d.message)).toEqual(['This task was deleted in another tab. Save your changes as a new task?']);
      await sealMatches(page);
    });
  });

  test.describe(`the other tab saves a theme while the dialog is open${when}`, () => {
    const vars = { '--bg': '#101010', '--text': '#f0f0f0', '--surface': '#202020', '--surface-2': '#181818', '--primary': '#aa00aa', '--accent': '#00aaaa' };
    const theme = (id, name) => ({ id, name, description: 'Custom theme', vars, particles: { h: 200, s: 1, l: 0.5, opacity: 0.4 } });
    const edited = (name) => ({ name, vars, particles: { h: 10, s: 0.5, l: 0.5, opacity: 0.2 } });
    const storedNames = async (page) => JSON.parse(await storedRaw(page, THEMES)).map((t) => t.name);
    const bSaves = (b) => () => b.evaluate((e) => commitThemeSave(e, null), edited(LATER));

    async function bootThemes(page) {
      await bootA(page, [task('t_st_a', 'Alpha')], { local: { [THEMES]: [theme('custom_t1', 'T1'), theme('custom_t2', 'T2')] } });
    }

    test(`the tile's delete: the other tab's theme survives and the deleted one is gone`, async ({ page, context }) => {
      await bootThemes(page);
      const b = await openClassic(context);
      await page.locator('#settingsBtn').click(); // the tiles are in Settings: a real click needs them open
      const seen = answerDuring(page, bSaves(b), { delay });
      await page.locator('#theme-presets .theme-tile', { hasText: 'T1' }).locator('.theme-tile-delete').click();
      await expect.poll(() => storedNames(page)).toEqual(['T2', LATER]);
      expect(seen.map((d) => d.message)).toEqual(['Delete this custom theme?']);
      // the tab's own list and tiles follow the stored list once the commit has run
      await expect.poll(() => page.evaluate(() => state.themeSystem.customThemes.map((t) => t.name))).toEqual(['T2', LATER]);
    });

    test(`a theme save after a prompt (the core of the editor's Save): the other tab's theme survives and the new one is saved`, async ({ page, context }) => {
      await bootThemes(page);
      const b = await openClassic(context);
      const seen = answerDuring(page, bSaves(b), { delay });
      // what saveCurrentThemeFromEditor does after asking for a name: the prompt, then the commit
      const id = await page.evaluate((e) => {
        storeDialog('prompt', 'Enter a name for your custom theme:', 'My Custom Theme');
        return new Promise((resolve) => commitThemeSave(e, null, resolve));
      }, edited('Mine'));
      expect(id).toMatch(/^custom_/);
      expect(await storedNames(page)).toEqual(['T1', 'T2', LATER, 'Mine']);
      expect(seen.map((d) => d.message)).toEqual(['Enter a name for your custom theme:']);
    });
  });
}

// Import replaces the list as a whole, so the other tab's write can't survive it. What the settle changes is when the commit reads
// storage: the confirm was answered, the commit may not read within 250 ms of it. The test reads the page's own `hw.tasks` reads.
test('import (replace) reads storage only after the settle that follows its confirm', async ({ page }) => {
  await bootA(page, [task('t_st_a', 'Alpha'), task('t_st_b', 'Beta')]);
  await page.evaluate(() => {
    window.__taskReads = [];
    const real = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key === 'hw.tasks') window.__taskReads.push(Date.now());
      return real.call(this, key);
    };
  });
  let answeredAt = 0;
  const seen = [];
  page.on('dialog', async (dialog) => {
    seen.push(dialog.message());
    await dialog.accept();
    answeredAt = Date.now();
  });
  const file = { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, tasks: [{ id: 't_st_imp', title: 'Imported', attachments: [] }] })) };
  await page.setInputFiles('#importFile', file);
  await expect.poll(() => storedTitles(page)).toEqual(['Imported']);
  expect(seen).toEqual(['Importing will OVERWRITE your current tasks. This is not reversible. Continue?']);
  await sealMatches(page);
  // the import's own read is the last one: it came at least 150 ms after the answer (the settle is 250 ms; the margin is for the
  // few milliseconds between the browser closing the dialog and the test hearing of it)
  const reads = await page.evaluate(() => window.__taskReads);
  expect(answeredAt).toBeGreaterThan(0);
  expect(reads.at(-1) - answeredAt).toBeGreaterThanOrEqual(150);
});

// The busy state shows while a commit waits for the settle, and ends when it has run. It shows as the progress cursor on New Task
// and on a card's checkbox; the page records both cursors in the step that adds the class (an observer), so the short window
// cannot be missed, and once the state has ended neither is progress any more.
test('a commit that waits out the settle shows the busy state and ends it', async ({ page }) => {
  await bootA(page, [task('t_st_a', 'Alpha'), task('t_st_b', 'Beta')]);
  page.on('dialog', (dialog) => dialog.accept());
  await page.evaluate(() => {
    const cursors = () => ['#newItemBtn', '#todoList .todo-item .check'].map((sel) => getComputedStyle(document.querySelector(sel)).cursor);
    new MutationObserver(() => {
      if (document.body.classList.contains('busy') && !window.__busyCursors) window.__busyCursors = cursors();
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.__cursors = cursors;
  });
  await cardOf(page, 'Beta').locator('.delete-btn').click();
  await expect(page.locator('body')).toHaveClass(/\bbusy\b/);
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha']);
  await expect(page.locator('body')).not.toHaveClass(/\bbusy\b/);
  expect(await page.evaluate(() => window.__busyCursors)).toEqual(['progress', 'progress']);
  expect(await page.evaluate(() => window.__cursors())).not.toContain('progress');
  await expect(page.locator('.todo-item .title')).toHaveText(['Alpha']);
});
