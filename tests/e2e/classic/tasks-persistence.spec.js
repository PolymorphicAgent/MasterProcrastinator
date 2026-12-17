// Characterization of classic's task list, part 3 (v1.1.0): reload persistence, what classic makes of stored data it
// finds (every legacy shape, a user without lastLoadedVersion, the empty first visit, a corrupt hw.tasks), long URLs,
// 300 tasks, and tasks that share file ids. Fixtures: tests/fixtures/v1-classic-*.json.
//
// B4 (the version check threw for noFirstVisit without lastLoadedVersion) was fixed in v1.1.4: those users see the notes once.
//
// Project choice: desktop, tablet and mobile run everything. No @nowebgl subset (tasks-crud.spec.js has it).
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { countFileDeletions } from './file-deletes.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { notesPath, watchVersionNotes } from './version-notes-support.js';
import { sealOf } from '../../helpers/seal.js';
import { pastTheDay, queueOf, queuedIds } from './queue-support.js';
import { DONE, KNOWN, TODO, addTask, answerDialogs, boot, bootFixture, card, expectLists, expectStamp, fixture, openEdit, storedTasks, task, waitForApp, setChecked, within } from './tasks-support.js';

guard();

const progress = (page) => page.evaluate(() => document.getElementById('progressBar').style.width);

characterize((base, dir) => {
  test.describe('reload persistence', () => {
    test('everything done in the UI is back after a reload: tasks, completed state, order, sort', async ({ page }) => {
      await boot(page, { base });
      await addTask(page, { title: 'Third', due: '2099-03-03' });
      await addTask(page, { title: 'Second', description: 'with **bold**' });
      await addTask(page, { title: 'First', color: '#00ff00' });
      await setChecked(card(page, 'Second').locator('.check'), true);
      await page.selectOption('#sortSelect', 'title');
      await expectLists(page, ['First', 'Third'], ['Second']);
      const stored = await storedTasks(page);

      await page.reload();
      await waitForApp(page);
      await expectLists(page, ['First', 'Third'], ['Second']); // sorted by title: the saved sort is applied
      expect(await storedTasks(page)).toEqual(stored);
      expect(await progress(page)).toBe('33.3333%');
      await expect(card(page, 'Second').locator('.desc b')).toHaveText('bold');
      await expect(card(page, 'First').locator('.color-strip')).toHaveCSS('background-color', 'rgb(0, 255, 0)');
    });

    // Changes on purpose in v1.1.2: classic writes its keys only when they change. Before, a load wrote hw.tasks '[]',
    // hw.sort, hw.autosaveAttachments and hw.particles; now a load of an empty list writes nothing.
    test('a known user with no tasks: a load writes nothing (the key set is what boot() seeded)', async ({ page }) => {
      await boot(page, { base });
      const local = await readLocal(page);
      expect(Object.keys(local).sort()).toEqual(['lastLoadedVersion', 'noFirstVisit']);
    });

    test('every edit is in hw.tasks at once (no wait for unload)', async ({ page }) => {
      await boot(page, { base, tasks: [task('t_per00001', 'Before')] });
      await openEdit(page, 'Before');
      await page.fill('#titleInput', 'After');
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      expect((await storedTasks(page))[0].title).toBe('After');
    });
  });

  test.describe('legacy item shapes', () => {
    // Changes on purpose in v1.1.2: the load-time write happens only when the dataURL migration changed something (v1.1.0
    // pinned that the load gave every task an attachments array: it no longer rewrites anything).
    test('every shape renders, and the load leaves storage as it was: no attachments array is added', async ({ page }) => {
      const fx = fixture('v1-classic-legacy-shapes.json');
      await bootFixture(page, 'v1-classic-legacy-shapes.json', {}, base);
      await expectLists(
        page,
        ['Full current shape', 'No createdAt', 'Only id and title', '(Untitled)', 'Null attachments', 'No id at all'],
        ['Completed is the number 1', 'Completed full shape'], // `completed: 1` is truthy
      );
      await expect(card(page, 'Completed is the number 1').locator('.check')).toBeChecked();
      await expect(page.locator(`${DONE} .check`)).toHaveCount(2);

      // due text, and nothing for a missing due
      await expect(card(page, 'Full current shape').locator('.due')).toHaveText(/ • in \d+ days$/);
      await expect(card(page, 'No createdAt').locator('.due')).toHaveText(/ • overdue$/);
      await expect(card(page, 'Only id and title').locator('.due')).toHaveText('');

      // a missing color falls back to the theme's primary color, a missing description renders empty
      await expect(card(page, 'Only id and title').locator('.color-strip')).toHaveAttribute('style', /var\(--primary\)/);
      await expect(card(page, 'Only id and title').locator('.desc')).toHaveText('');
      await expect(card(page, 'Only id and title').locator('.icon')).toHaveAttribute('src', 'img/placeholder.png');

      // classic never gives a stored task an id, so its card says so
      await expect(card(page, 'No id at all')).toHaveAttribute('data-id', 'undefined');

      const seeded = fx.local['hw.tasks'];
      expect(await storedTasks(page)).toEqual(seeded); // null and missing attachments stay null and missing
      // no createdAt, completed or attachments is invented
      const minimal = (await storedTasks(page)).find((t) => t.id === 't_minimal1');
      expect(Object.keys(minimal).sort()).toEqual(['id', 'title']);
    });

    // Changes on purpose in v1.1.2: cards resolve to tasks by object, so Edit of a task without an id opens "Edit Task" on it
    // (v1.1.0 pinned that it opened the empty New Task dialog, because openEditor looked the task up by its undefined id).
    test('a task without an id: Edit opens that task, Delete and the checkbox still work', async ({ page }) => {
      await bootFixture(page, 'v1-classic-legacy-shapes.json', {}, base);
      await card(page, 'No id at all').locator('.edit-btn').click();
      await expect(page.locator('#dialogTitle')).toHaveText('Edit Task');
      await expect(page.locator('#titleInput')).toHaveValue('No id at all');
      await page.locator('#cancelItemBtn').click();

      await setChecked(card(page, 'No id at all').locator('.check'), true);
      await expect(page.locator(`${DONE} .title`).filter({ hasText: 'No id at all' })).toHaveCount(1);
      answerDialogs(page, true);
      await card(page, 'No id at all').locator('.delete-btn').click();
      await expect(page.locator('.todo-item .title').filter({ hasText: 'No id at all' })).toHaveCount(0);
    });

    test('a stored task without createdAt can be duplicated and completed like any other', async ({ page }) => {
      await bootFixture(page, 'v1-classic-legacy-shapes.json', {}, base);
      await card(page, 'No createdAt').locator('.duplicate-btn').click();
      await expect(card(page, 'No createdAt (copy)')).toBeVisible();
      const win = await within(page, () => setChecked(card(page, 'No createdAt').locator('.check'), true));
      await expect(page.locator(`${DONE} .title`).filter({ hasText: /^No createdAt$/ })).toHaveCount(1);
      const stored = await storedTasks(page);
      // Changes on purpose in v1.1.2 (item 8): completing stamps completedAt and updatedAt; the task still has no createdAt
      const { completedAt, updatedAt, ...done } = stored.find((t) => t.id === 't_nocreate');
      expect(done).toEqual({ ...fixture('v1-classic-legacy-shapes.json').local['hw.tasks'][1], completed: true });
      expectStamp(completedAt, win);
      expect(updatedAt).toBe(completedAt);
      // the duplicate of a task with no createdAt gets one (B13, item 8)
      const copy = stored.find((t) => t.title === 'No createdAt (copy)');
      expect(typeof copy.createdAt).toBe('number');
      expect(copy.updatedAt).toBe(copy.createdAt);
    });
  });

  // Changes on purpose in v1.1.4 (B4): the missing lastLoadedVersion no longer throws and these users see the notes once (the dialog that
  // the test used to find closed, and the B4 allowance, are gone). The notes are the real file since v1.1.6 (version-notes-support.js watches the request).
  test.describe('users from before lastLoadedVersion existed', () => {
    test('their tasks load, the notes open once, and the app works', async ({ page }) => {
      const requests = await watchVersionNotes(page);
      const fx = fixture('v1-classic-legacy-no-version.json');
      await seed(page, { local: fx.local });
      await page.goto(base);
      await waitForApp(page);
      await expectLists(page, ['Old user task one'], ['Old user task two']);
      await expect(page.locator('#readmeModal')).toBeVisible(); // the notes, once
      await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
      expect(requests).toHaveLength(1);
      expect(JSON.parse((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion)).toEqual(classicVersion(dir));
      await page.locator('#closeReadmeBtn').click();
      await expect(page.locator('#readmeModal')).toBeHidden();
      await addTask(page, { title: 'Added by an old user' });
      await expectLists(page, ['Added by an old user', 'Old user task one'], ['Old user task two']);
      expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Added by an old user', 'Old user task one', 'Old user task two']);
    });
  });

  test.describe('the empty first visit', () => {
    test('shows the About dialog over two empty lists, then writes the visit markers', async ({ page }) => {
      const fx = fixture('v1-classic-first-visit.json');
      await seed(page, { local: fx.local, files: fx.files });
      await page.goto(base);
      await waitForApp(page);
      await expect(page.locator('#readmeModal')).toBeVisible();
      await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
      await expect(page.locator('#readmeContent')).not.toHaveText('Loading...');
      await expect(page.locator('#readmeContent')).not.toContainText('Error loading');
      await expectLists(page, [], []);

      const local = await readLocal(page);
      expect(local.noFirstVisit).toBe('true');
      expect(JSON.parse(local.lastLoadedVersion)).toEqual(classicVersion(dir));
      expect(local['hw.tasks']).toBeUndefined(); // v1.1.2: nothing was changed, so nothing is written (it used to be '[]')
      expect(await readFiles(page)).toEqual([]);
    });

    test('after closing About the user can add a task, and the next visit has no About', async ({ page }) => {
      await seed(page, { local: {} });
      await page.goto(base);
      await waitForApp(page);
      await expect(page.locator('#readmeModal')).toBeVisible();
      await page.locator('#closeReadmeBtn').click();
      await expect(page.locator('#readmeModal')).toBeHidden();
      await addTask(page, { title: 'My first task' });
      await page.reload();
      await waitForApp(page);
      await expectLists(page, ['My first task'], []);
      await expect(page.locator('#readmeModal')).toBeHidden();
    });
  });

  // Changes on purpose in v1.1.2 (§4.4): a corrupt hw.tasks is never overwritten (it used to be replaced by "[]" at the first
  // save, and the load's own save did it before the user did anything). Every mutation is refused while it is unreadable; the
  // notice and "Export raw data" are checked in sync-notices.spec.js. An empty string is not corrupt: like an absent key it is an
  // empty list.
  test.describe('a corrupt hw.tasks', () => {
    // The fixture's `base` is a known user at VERSION 1.0; since the bump (v1.1.6) it is the current one, or the notes dialog would cover the page.
    const { base: fixtureBase, cases } = fixture('v1-classic-corrupt-tasks.json');
    const seedBase = { ...fixtureBase, lastLoadedVersion: classicVersion(dir) };
    const unreadable = cases.filter((c) => c.raw !== '');

    for (const c of unreadable) {
      test(`${c.name}: empty lists, the value stays as it is, nothing is written, and mutations are refused`, async ({ page }) => {
        const warnings = [];
        page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
        await seed(page, { local: { ...seedBase, 'hw.tasks': c.raw } });
        expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(c.raw);
        await page.goto(base);
        await waitForApp(page); // state.loaded is true on the unreadable path too
        expect(await page.evaluate(() => state.unreadable)).toBe(true);
        await expectLists(page, [], []);
        const local = await readLocal(page);
        expect(local['hw.tasks']).toBe(c.raw);
        expect(local['hw.tasksSeal']).toBeUndefined(); // no seal for it, no marker, nothing
        expect(local['hw.tasksSealBroken']).toBeUndefined();
        // JSON.parse failures are logged as a warning; a value that parses but is no array is not
        expect(warnings.some((w) => w.startsWith('loadLocal error'))).toBe(['truncated JSON', 'not JSON at all'].includes(c.name));

        // New Task does nothing (openEditor's gate and the commit's), and the shortcut neither
        await page.locator('#newItemBtn').click();
        await page.keyboard.press('n');
        await expect(page.locator('#itemDialog')).toBeHidden();
        expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(c.raw);
      });
    }

    test('the empty string is an empty list: nothing is written at load, and the first task is stored with its seal', async ({ page }) => {
      await seed(page, { local: { ...seedBase, 'hw.tasks': '' } });
      await page.goto(base);
      await waitForApp(page);
      expect(await page.evaluate(() => state.unreadable)).toBe(false);
      await expectLists(page, [], []);
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe('');
      await addTask(page, { title: 'Fresh start' });
      await expectLists(page, ['Fresh start'], []);
      expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Fresh start']);
      const local = await readLocal(page, ['hw.tasks', 'hw.tasksSeal']);
      expect(local['hw.tasksSeal']).toBe(sealOf(local['hw.tasks']));
    });
  });

  test.describe('a hw.tasks array with a null entry', () => {
    // Changes on purpose in v1.1.2: entries that are not objects are kept in place on every write, and neither shown nor
    // counted. v1.1.0 pinned that loadLocal threw on a null entry and start-up stopped (with a guard allowance, now gone).
    test('start-up works: the null is not shown or counted, and it stays in storage through a write', async ({ page }) => {
      await seed(page, { local: { ...KNOWN, 'hw.tasks': '[null]' } });
      await page.goto(base);
      await waitForApp(page);
      await expectLists(page, [], []);
      expect(await progress(page)).toBe('0%');
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe('[null]'); // the load wrote no list
      await addTask(page, { title: 'After the null' });
      await expectLists(page, ['After the null'], []);
      const stored = JSON.parse((await readLocal(page, ['hw.tasks']))['hw.tasks']);
      expect(stored).toHaveLength(2);
      expect(stored[0].title).toBe('After the null');
      expect(stored[1]).toBeNull();
    });
  });

  test.describe('a stored attachment without a name', () => {
    // Changes on purpose in v1.1.3 (R10, OPS-4): render() used to throw on it (ensurePathLength(a.name, 35) with a.name undefined), so
    // initApp stopped and no task was drawn. A name that isn't a non-empty string shows as 'file', the draw finishes and the progress
    // bar is set, and nothing is written back. The odd-types spec (untrusted-odd-fields) covers the other types.
    test('the card shows the name "file", the draw finishes, and storage is not rewritten by it', async ({ page }) => {
      const raw = JSON.stringify([task('t_noname01', 'Nameless attachment', { attachments: [{ id: 'f_noname01' }] })]);
      await seed(page, { local: { ...KNOWN, 'hw.tasks': raw } });
      await page.goto(base);
      await waitForApp(page);
      await expect(card(page, 'Nameless attachment').locator('.attachment-pill span')).toHaveText('file');
      await expect(card(page, 'Nameless attachment').locator('.attachment-pill')).toHaveAttribute('title', 'file');
      expect(await progress(page)).toBe('0%'); // updateProgress() was reached
      // nothing writes the list (v1.1.2: not the load, not the render), so the attachment is as it was stored
      expect((await storedTasks(page))[0].attachments).toEqual([{ id: 'f_noname01' }]);
    });
  });

  test.describe('long URLs', () => {
    // B3 (a long URL widens the page) is not asserted here.

    test('a bare long URL becomes one link with the whole URL as href and text', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-long-urls.json', {}, base);
      const link = card(page, 'Bare long URL').locator('.desc a');
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute('href', fx.longUrl);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer'); // v1.1.3
      await expect(link).toHaveText(fx.longUrl);
      expect(fx.longUrl.length).toBeGreaterThan(1000);
    });

    // Changes on purpose in v1.1.3 (the owner's choice, 2026-12-07): a bare link ends before trailing punctuation. The full stop after
    // https://example.org/short used to be part of the link (href https://example.org/short.); now the link stops before it and the
    // stop stays as text after the link.
    test('in prose the link ends at the next space, before a trailing full stop', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-long-urls.json', {}, base);
      const links = card(page, 'URL in prose').locator('.desc a');
      await expect(links).toHaveCount(2);
      await expect(links.nth(0)).toHaveAttribute('href', fx.longUrl);
      await expect(links.nth(1)).toHaveAttribute('href', 'https://example.org/short');
      await expect(links.nth(1)).toHaveText('https://example.org/short');
      await expect(card(page, 'URL in prose').locator('.desc')).toContainText(' for the details, then https://example.org/short.');
      expect(await card(page, 'URL in prose').locator('.desc').evaluate((el) => el.lastChild.textContent)).toBe('.'); // the stop is text after the link
    });

    test('two URLs on two lines are two links', async ({ page }) => {
      await bootFixture(page, 'v1-classic-long-urls.json', {}, base);
      const links = card(page, 'Two URLs on two lines').locator('.desc a');
      await expect(links).toHaveCount(2);
      await expect(links.nth(0)).toHaveAttribute('href', 'http://example.com/one');
      await expect(links.nth(1)).toHaveAttribute('href', 'https://example.net/two?x=1&y=2');
      await expect(links.nth(1)).toHaveAttribute('rel', 'noopener noreferrer'); // v1.1.3
    });

    test('a very long title is shown whole, and every long text survives edit-and-save and a reload', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-long-urls.json', {}, base);
      const longTitle = fx.local['hw.tasks'][3].title;
      await expect(page.locator(`${TODO} .title`).nth(3)).toHaveText(longTitle);

      await openEdit(page, 'Bare long URL');
      await expect(page.locator('#descInput')).toHaveValue(fx.longUrl);
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      await page.reload();
      await waitForApp(page);
      expect(await storedTasks(page)).toEqual(fx.local['hw.tasks']);
    });
  });

  test.describe('300 tasks', () => {
    test('all render in manual order, and the counts, the progress bar and a reload agree', async ({ page }) => {
      const fx = await bootFixture(page, 'v1-classic-300-tasks.json', {}, base);
      const seeded = fx.local['hw.tasks'];
      await expect(page.locator(TODO)).toHaveCount(200);
      await expect(page.locator(DONE)).toHaveCount(100);
      await expect(page.locator(`${TODO} .title`).first()).toHaveText('Bulk task 001');
      await expect(page.locator(`${TODO} .title`).last()).toHaveText('Bulk task 299');
      await expect(page.locator(`${DONE} .title`).first()).toHaveText('Bulk task 000');
      expect(await progress(page)).toBe('33.3333%');
      expect(await storedTasks(page)).toEqual(seeded);

      await page.reload();
      await expect(page.locator(TODO)).toHaveCount(200);
      await expect(page.locator(DONE)).toHaveCount(100);
    });

    test('filter, complete, duplicate, delete and add on a long list', async ({ page }) => {
      await bootFixture(page, 'v1-classic-300-tasks.json', {}, base);
      await expect(page.locator(TODO)).toHaveCount(200);
      await page.fill('#searchInput', 'task 29');
      await expect(page.locator('.todo-item')).toHaveCount(10); // 290 to 299, both lists
      await page.fill('#searchInput', '');
      await expect(page.locator(TODO)).toHaveCount(200);

      await card(page, 'Bulk task 150').locator('.duplicate-btn').click(); // 150 is divisible by 3: completed, so the copy is active
      await expect(page.locator(TODO)).toHaveCount(201);
      await setChecked(card(page, 'Bulk task 299').locator('.check'), true);
      await expect(page.locator(DONE)).toHaveCount(101);
      answerDialogs(page, true);
      await card(page, 'Bulk task 298').locator('.delete-btn').click();
      await addTask(page, { title: 'Bulk task 300' });

      await expect(page.locator(TODO)).toHaveCount(200); // 200 + copy - 299 - 298 + new
      await expect(page.locator(`${TODO} .title`).first()).toHaveText('Bulk task 300');
      const stored = await storedTasks(page);
      expect(stored).toHaveLength(301); // 300 + copy - 298 + new
      await page.reload();
      await expect(page.locator(TODO)).toHaveCount(200);
      await expect(page.locator(DONE)).toHaveCount(101);
      expect(await storedTasks(page)).toEqual(stored);
    });
  });

  test.describe('tasks that share file ids', () => {
    const fileIds = async (page) => (await readFiles(page)).map((f) => f.id);

    test('every card shows the shared icon', async ({ page }) => {
      await bootFixture(page, 'v1-classic-shared-files.json', {}, base);
      for (const title of ['Shares icon and attachment', 'Shares icon and attachment (copy)', 'Shares the icon only']) {
        await expect(card(page, title).locator('.icon')).toHaveAttribute('src', /^blob:/);
      }
    });

    // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
    test('deleting tasks queues a file only when the last task using it is gone, and the processor deletes it a day later', async ({ page }) => {
      await page.clock.install(); // time still flows; the test lets a day pass at the end
      await bootFixture(page, 'v1-classic-shared-files.json', {}, base);
      answerDialogs(page, true);
      expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);

      await card(page, 'Shares icon and attachment').locator('.delete-btn').click(); // t_shared001: also had solo.txt
      await expect.poll(() => queuedIds(page)).toEqual(['f_solo0001']); // the others are still used
      await card(page, 'Shares icon and attachment (copy)').locator('.delete-btn').click(); // the last user of shared.txt
      await expect.poll(() => queuedIds(page)).toEqual(['f_solo0001', 'f_sharedatt']);
      await card(page, 'Shares the icon only').locator('.delete-btn').click();
      await expect.poll(() => queuedIds(page)).toEqual(['f_solo0001', 'f_sharedatt', 'f_sharedico']);
      expect(await storedTasks(page)).toEqual([]);
      expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']); // nothing was deleted at once

      await pastTheDay(page);
      expect(await fileIds(page)).toEqual([]);
      expect(await queueOf(page)).toEqual([]);
    });

    // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
    test('a duplicate shares the files of its original: no blob is copied, and none is deleted while a copy uses it', async ({ page }) => {
      await page.clock.install();
      await bootFixture(page, 'v1-classic-shared-files.json', {}, base);
      answerDialogs(page, true);
      const byId = (id) => page.locator(`.todo-item[data-id="${id}"]`);
      await byId('t_shared001').locator('.duplicate-btn').click();
      await expect(page.locator('.todo-item')).toHaveCount(4);
      expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']); // nothing new was stored
      const copy = (await storedTasks(page))[1]; // inserted right after the original
      expect(copy.id).not.toBe('t_shared001');
      expect(copy.iconId).toBe('f_sharedico');
      expect(copy.attachments.map((a) => a.id)).toEqual(['f_sharedatt', 'f_solo0001']);

      // delete the three originals: the copy still uses all three files
      const deletions = await countFileDeletions(page);
      for (const id of ['t_shared001', 't_shared002', 't_shared003']) await byId(id).locator('.delete-btn').click();
      await expect(page.locator('.todo-item')).toHaveCount(1);
      expect(await deletions()).toEqual([]); // deleteTask decides synchronously: a wrong deletion would have been called by now
      expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);

      // the three deleted originals queued only what the copy does not use (f_solo0001 is the copy's too: nothing is queued)
      expect(await queueOf(page)).toEqual([]);
      await byId(copy.id).locator('.delete-btn').click();
      await expect.poll(() => queuedIds(page)).toHaveLength(3);
      expect(await deletions()).toEqual([]); // queued, not deleted at once
      expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);
      await pastTheDay(page);
      expect(await fileIds(page)).toEqual([]);
      expect((await deletions()).sort()).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']); // the counter does see real deletions
    });

    test('editing a task keeps its icon and attachments', async ({ page }) => {
      await bootFixture(page, 'v1-classic-shared-files.json', {}, base);
      await openEdit(page, 'Shares the icon only');
      await page.fill('#titleInput', 'Renamed');
      await page.locator('#saveItemBtn').click();
      await expect(page.locator('#itemDialog')).toBeHidden();
      const t = (await storedTasks(page)).find((x) => x.id === 't_shared003');
      expect(t).toMatchObject({ title: 'Renamed', iconId: 'f_sharedico', attachments: [] });
      expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);
    });
  });
});
