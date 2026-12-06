// Characterization of classic's task list, part 3 (v1.1.0): reload persistence, what classic makes of stored data it
// finds (every legacy shape, a user without lastLoadedVersion, the empty first visit, a corrupt hw.tasks), long URLs,
// 300 tasks, and tasks that share file ids. Fixtures: tests/fixtures/v1-classic-*.json.
//
// B4 (the version check throws for noFirstVisit without lastLoadedVersion) is declared with an allowance where a
// scenario cannot avoid its page error; its test.fail() belongs to the bugs1 spec.
//
// Project choice: desktop, tablet and mobile run everything. No @nowebgl subset (tasks-crud.spec.js has it).
// Not @forcedark: Force Dark changes how pixels are painted, and every assertion here reads the DOM, storage, files or
// text, never anything that depends on painting.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { countFileDeletions } from './file-deletes.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { classicVersion } from '../../helpers/classic-version.js';
import {
  DONE, KNOWN, TODO, addTask, answerDialogs, boot, bootFixture, card, expectLists, fixture, openEdit, storedTasks, task, waitForApp, tap, setChecked,
} from './tasks-support.js';

const progress = (page) => page.evaluate(() => document.getElementById('progressBar').style.width);

test.describe('reload persistence', () => {
  guard();

  test('everything done in the UI is back after a reload: tasks, completed state, order, sort', async ({ page }) => {
    await boot(page);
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

  // Changes on purpose in v1.1.2: classic writes its keys only when they change, so a load of unchanged data writes less.
  test('a known user with no tasks: after load, localStorage holds exactly these keys', async ({ page }) => {
    await boot(page);
    const local = await readLocal(page);
    // boot() seeds noFirstVisit and lastLoadedVersion; classic itself writes the other four on load. The theme system and
    // the particle count write nothing until the user changes them (the key set is from an observed run).
    expect(Object.keys(local).sort()).toEqual(['hw.autosaveAttachments', 'hw.particles', 'hw.sort', 'hw.tasks', 'lastLoadedVersion', 'noFirstVisit']);
    expect(local['hw.tasks']).toBe('[]');
    expect(local['hw.sort']).toBe('manual');
    expect(local['hw.autosaveAttachments']).toBe('1');
    expect(local['hw.particles']).toBe('1');
  });

  test('every edit is in hw.tasks at once (no wait for unload)', async ({ page }) => {
    await boot(page, { tasks: [task('t_per00001', 'Before')] });
    await openEdit(page, 'Before');
    await page.fill('#titleInput', 'After');
    await tap(page.locator('#saveItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect((await storedTasks(page))[0].title).toBe('After');
  });
});

test.describe('legacy item shapes', () => {
  guard();

  // Changes on purpose in v1.1.2: the load-time write happens only when the dataURL migration changed something.
  test('every shape renders, and the first load rewrites storage only by giving every task an attachments array', async ({ page }) => {
    const fx = fixture('v1-classic-legacy-shapes.json');
    await bootFixture(page, 'v1-classic-legacy-shapes.json');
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
    const expected = seeded.map((t) => ({ ...t, attachments: t.attachments ?? [] })); // null and missing become []
    expect(await storedTasks(page)).toEqual(expected);
    // no createdAt or completed is invented
    const minimal = (await storedTasks(page)).find((t) => t.id === 't_minimal1');
    expect(Object.keys(minimal).sort()).toEqual(['attachments', 'id', 'title']);
  });

  test('a task without an id: Edit opens the New Task dialog (odd), Delete and the checkbox still work', async ({ page }) => {
    await bootFixture(page, 'v1-classic-legacy-shapes.json');
    await tap(card(page, 'No id at all').locator('.edit-btn'));
    await expect(page.locator('#dialogTitle')).toHaveText('New Task'); // openEditor(undefined) is the "new" path
    await expect(page.locator('#titleInput')).toHaveValue('');
    await tap(page.locator('#cancelItemBtn'));

    await setChecked(card(page, 'No id at all').locator('.check'), true);
    await expect(page.locator(`${DONE} .title`).filter({ hasText: 'No id at all' })).toHaveCount(1);
    answerDialogs(page, true);
    await tap(card(page, 'No id at all').locator('.delete-btn'));
    await expect(page.locator('.todo-item .title').filter({ hasText: 'No id at all' })).toHaveCount(0);
  });

  test('a stored task without createdAt can be duplicated and completed like any other', async ({ page }) => {
    await bootFixture(page, 'v1-classic-legacy-shapes.json');
    await tap(card(page, 'No createdAt').locator('.duplicate-btn'));
    await expect(card(page, 'No createdAt (copy)')).toBeVisible();
    await setChecked(card(page, 'No createdAt').locator('.check'), true);
    await expect(page.locator(`${DONE} .title`).filter({ hasText: /^No createdAt$/ })).toHaveCount(1);
    const stored = await storedTasks(page);
    expect(stored.find((t) => t.id === 't_nocreate')).toEqual({ ...fixture('v1-classic-legacy-shapes.json').local['hw.tasks'][1], completed: true });
  });
});

// Changes on purpose in v1.1.4 (B4): the missing lastLoadedVersion no longer throws, and these users see the 1.1 notes once (the hidden readme dialog and the B4 allowance go).
test.describe('users from before lastLoadedVersion existed', () => {
  // B4: the onload version check does JSON.parse(undefined) and throws, after the app has started.
  guard({ allow: [{ match: /"undefined" is not valid JSON/, reason: 'B4: noFirstVisit without lastLoadedVersion makes onPageLoad throw' }] });

  test('their tasks load and the app works', async ({ page }) => {
    const fx = fixture('v1-classic-legacy-no-version.json');
    await seed(page, { local: fx.local });
    await page.goto(CLASSIC_URL);
    await waitForApp(page);
    await expectLists(page, ['Old user task one'], ['Old user task two']);
    await expect(page.locator('#readmeModal')).toBeHidden(); // they are not first-time visitors
    await addTask(page, { title: 'Added by an old user' });
    await expectLists(page, ['Added by an old user', 'Old user task one'], ['Old user task two']);
    expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Added by an old user', 'Old user task one', 'Old user task two']);
  });
});

test.describe('the empty first visit', () => {
  guard();

  test('shows the About dialog over two empty lists, then writes the visit markers', async ({ page }) => {
    const fx = fixture('v1-classic-first-visit.json');
    await seed(page, { local: fx.local, files: fx.files });
    await page.goto(CLASSIC_URL);
    await waitForApp(page);
    await expect(page.locator('#readmeModal')).toBeVisible();
    await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
    await expect(page.locator('#readmeContent')).not.toHaveText('Loading...');
    await expect(page.locator('#readmeContent')).not.toContainText('Error loading');
    await expectLists(page, [], []);

    const local = await readLocal(page);
    expect(local.noFirstVisit).toBe('true');
    expect(JSON.parse(local.lastLoadedVersion)).toEqual(classicVersion());
    expect(local['hw.tasks']).toBe('[]');
    expect(await readFiles(page)).toEqual([]);
  });

  test('after closing About the user can add a task, and the next visit has no About', async ({ page }) => {
    await seed(page, { local: {} });
    await page.goto(CLASSIC_URL);
    await waitForApp(page);
    await expect(page.locator('#readmeModal')).toBeVisible();
    await tap(page.locator('#closeReadmeBtn'));
    await expect(page.locator('#readmeModal')).toBeHidden();
    await addTask(page, { title: 'My first task' });
    await page.reload();
    await waitForApp(page);
    await expectLists(page, ['My first task'], []);
    await expect(page.locator('#readmeModal')).toBeHidden();
  });
});

// Changes on purpose in v1.1.2 (§4.4): a corrupt hw.tasks blocks mutations and offers "Export raw data"; it is no longer overwritten with [].
test.describe('a corrupt hw.tasks', () => {
  guard();
  const { base, cases } = fixture('v1-classic-corrupt-tasks.json');

  for (const c of cases) {
    // Pinned as it is: classic starts with empty lists and its first save overwrites the unreadable value with "[]".
    test(`${c.name}: empty lists, the app works, and the value is replaced by []`, async ({ page }) => {
      const warnings = [];
      page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
      await seed(page, { local: { ...base, 'hw.tasks': c.raw } });
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe(c.raw);
      await page.goto(CLASSIC_URL);
      await waitForApp(page);
      await expectLists(page, [], []);
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe('[]');
      // JSON.parse failures are logged as a warning; a value that parses but is no array is not
      expect(warnings.some((w) => w.startsWith('loadLocal error'))).toBe(['truncated JSON', 'not JSON at all'].includes(c.name));

      await addTask(page, { title: 'Fresh start' });
      await expectLists(page, ['Fresh start'], []);
      expect((await storedTasks(page)).map((t) => t.title)).toEqual(['Fresh start']);
    });
  }
});

test.describe('a hw.tasks array with a null entry', () => {
  // Not in roadmap §10; pinned as it is. loadLocal reads `task.iconDataURL` of null, throws, and initApp never renders.
  guard({ allow: [{ match: /Cannot read properties of null/, reason: 'pinned odd (not a §10 bug): loadLocal throws on a null entry of hw.tasks and start-up stops' }] });

  test('start-up stops with a page error, nothing is rendered and the stored value is left alone', async ({ page }) => {
    await seed(page, { local: { ...KNOWN, 'hw.tasks': '[null]' } });
    const failed = page.waitForEvent('pageerror');
    await page.goto(CLASSIC_URL);
    expect((await failed).message).toMatch(/Cannot read properties of null/);
    await expect(page.locator('.todo-item')).toHaveCount(0);
    expect((await readLocal(page, ['hw.tasks']))['hw.tasks']).toBe('[null]');
  });
});

test.describe('a stored attachment without a name', () => {
  // Not in roadmap §10; pinned as it is. renderItem calls ensurePathLength(a.name, 35) and a.name is undefined, so
  // render() throws part-way, initApp stops, and the progress bar and the particles are never set up.
  guard({ allow: [{ match: /Cannot read properties of undefined \(reading 'length'\)/, reason: 'pinned odd (not a §10 bug): render throws on an attachment without a name' }] });

  test('the first render throws; storage is not rewritten by it', async ({ page }) => {
    const raw = JSON.stringify([task('t_noname01', 'Nameless attachment', { attachments: [{ id: 'f_noname01' }] })]);
    await seed(page, { local: { ...KNOWN, 'hw.tasks': raw } });
    const failed = page.waitForEvent('pageerror');
    await page.goto(CLASSIC_URL);
    expect((await failed).message).toMatch(/Cannot read properties of undefined/);
    expect(await progress(page)).toBe(''); // updateProgress() was never reached
    // loadLocal's own save ran before the render and rebuilt the attachment (name and type are undefined, so dropped)
    expect((await storedTasks(page))[0].attachments).toEqual([{ id: 'f_noname01' }]);
  });
});

test.describe('long URLs', () => {
  guard();
  // B3 (a long URL widens the page) is not asserted here.

  test('a bare long URL becomes one link with the whole URL as href and text', async ({ page }) => {
    const fx = await bootFixture(page, 'v1-classic-long-urls.json');
    const link = card(page, 'Bare long URL').locator('.desc a');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', fx.longUrl);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveText(fx.longUrl);
    expect(fx.longUrl.length).toBeGreaterThan(1000);
  });

  test('in prose the link ends at the next space (a trailing full stop is part of the link)', async ({ page }) => {
    const fx = await bootFixture(page, 'v1-classic-long-urls.json');
    const links = card(page, 'URL in prose').locator('.desc a');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute('href', fx.longUrl);
    await expect(links.nth(1)).toHaveAttribute('href', 'https://example.org/short.');
    await expect(card(page, 'URL in prose').locator('.desc')).toContainText(' for the details, then ');
  });

  test('two URLs on two lines are two links', async ({ page }) => {
    await bootFixture(page, 'v1-classic-long-urls.json');
    const links = card(page, 'Two URLs on two lines').locator('.desc a');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute('href', 'http://example.com/one');
    await expect(links.nth(1)).toHaveAttribute('href', 'https://example.net/two?x=1&y=2');
  });

  test('a very long title is shown whole, and every long text survives edit-and-save and a reload', async ({ page }) => {
    const fx = await bootFixture(page, 'v1-classic-long-urls.json');
    const longTitle = fx.local['hw.tasks'][3].title;
    await expect(page.locator(`${TODO} .title`).nth(3)).toHaveText(longTitle);

    await openEdit(page, 'Bare long URL');
    await expect(page.locator('#descInput')).toHaveValue(fx.longUrl);
    await tap(page.locator('#saveItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    await page.reload();
    await waitForApp(page);
    expect(await storedTasks(page)).toEqual(fx.local['hw.tasks']);
  });
});

test.describe('300 tasks', () => {
  guard();

  test('all render in manual order, and the counts, the progress bar and a reload agree', async ({ page }) => {
    const fx = await bootFixture(page, 'v1-classic-300-tasks.json');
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
    await bootFixture(page, 'v1-classic-300-tasks.json');
    await expect(page.locator(TODO)).toHaveCount(200);
    await page.fill('#searchInput', 'task 29');
    await expect(page.locator('.todo-item')).toHaveCount(10); // 290 to 299, both lists
    await page.fill('#searchInput', '');
    await expect(page.locator(TODO)).toHaveCount(200);

    await tap(card(page, 'Bulk task 150').locator('.duplicate-btn')); // 150 is divisible by 3: completed, so the copy is active
    await expect(page.locator(TODO)).toHaveCount(201);
    await setChecked(card(page, 'Bulk task 299').locator('.check'), true);
    await expect(page.locator(DONE)).toHaveCount(101);
    answerDialogs(page, true);
    await tap(card(page, 'Bulk task 298').locator('.delete-btn'));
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
  guard();
  const fileIds = async (page) => (await readFiles(page)).map((f) => f.id);

  test('every card shows the shared icon', async ({ page }) => {
    await bootFixture(page, 'v1-classic-shared-files.json');
    for (const title of ['Shares icon and attachment', 'Shares icon and attachment (copy)', 'Shares the icon only']) {
      await expect(card(page, title).locator('.icon')).toHaveAttribute('src', /^blob:/);
    }
  });

  // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
  test('deleting tasks removes a file only when the last task using it is gone', async ({ page }) => {
    await bootFixture(page, 'v1-classic-shared-files.json');
    answerDialogs(page, true);
    expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);

    await tap(card(page, 'Shares icon and attachment').locator('.delete-btn')); // t_shared001: also had solo.txt
    await expect.poll(() => fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico']);
    await tap(card(page, 'Shares icon and attachment (copy)').locator('.delete-btn')); // the last user of shared.txt
    await expect.poll(() => fileIds(page)).toEqual(['f_sharedico']);
    await tap(card(page, 'Shares the icon only').locator('.delete-btn'));
    await expect.poll(() => fileIds(page)).toEqual([]);
    expect(await storedTasks(page)).toEqual([]);
  });

  // Changes on purpose in v1.1.3 (B8): a freed file is queued in mp.pendingDeletes and deleted after 24 hours, not at once.
  test('a duplicate shares the files of its original: no blob is copied, and none is deleted while a copy uses it', async ({ page }) => {
    await bootFixture(page, 'v1-classic-shared-files.json');
    answerDialogs(page, true);
    const byId = (id) => page.locator(`.todo-item[data-id="${id}"]`);
    await tap(byId('t_shared001').locator('.duplicate-btn'));
    await expect(page.locator('.todo-item')).toHaveCount(4);
    expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']); // nothing new was stored
    const copy = (await storedTasks(page))[1]; // inserted right after the original
    expect(copy.id).not.toBe('t_shared001');
    expect(copy.iconId).toBe('f_sharedico');
    expect(copy.attachments.map((a) => a.id)).toEqual(['f_sharedatt', 'f_solo0001']);

    // delete the three originals: the copy still uses all three files
    const deletions = await countFileDeletions(page);
    for (const id of ['t_shared001', 't_shared002', 't_shared003']) await tap(byId(id).locator('.delete-btn'));
    await expect(page.locator('.todo-item')).toHaveCount(1);
    expect(await deletions()).toEqual([]); // deleteTask decides synchronously: a wrong deletion would have been called by now
    expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);

    await tap(byId(copy.id).locator('.delete-btn'));
    await expect.poll(() => fileIds(page)).toEqual([]);
    expect((await deletions()).sort()).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']); // the counter does see real deletions
  });

  test('editing a task keeps its icon and attachments', async ({ page }) => {
    await bootFixture(page, 'v1-classic-shared-files.json');
    await openEdit(page, 'Shares the icon only');
    await page.fill('#titleInput', 'Renamed');
    await tap(page.locator('#saveItemBtn'));
    await expect(page.locator('#itemDialog')).toBeHidden();
    const t = (await storedTasks(page)).find((x) => x.id === 't_shared003');
    expect(t).toMatchObject({ title: 'Renamed', iconId: 'f_sharedico', attachments: [] });
    expect(await fileIds(page)).toEqual(['f_sharedatt', 'f_sharedico', 'f_solo0001']);
  });
});
