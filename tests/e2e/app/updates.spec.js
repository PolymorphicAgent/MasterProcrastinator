// The update check, the prompt and what an outdated tab stops doing (v1.7.0; roadmap section 7 v1.7.0 and the brief's Tests, "UP"). Every answer for
// `version.json` comes from a route, so no test depends on what is deployed. UP2 to UP4 are the roadmap's sentence: a tab that has seen another build passes
// the 20-minute tick with no IndexedDB delete and no backup write, and a check that fails, is offline or is malformed leaves the maintenance running.
//
// The runs: UP1 (`@smoke`) in the five projects, UP6 in the three Chromium ones (the prompt's place is a matter of width), the others on desktop only
// (storage and network don't depend on the width). Playwright's WebKit cannot store a Blob in IndexedDB: UP1 runs there on a read-only store.
//
// The fake tick (`runToTick`): the check's 10 s deadline runs on the page's fake clock and its answer on the real one, so less than 10 s of fake time may
// follow the tick. After any earlier clock step a plain `runFor(20 min)` would abort the check.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   UP1   only a higher `version` marks the tab (the rollback target's 1.3.9 shows no prompt)
//   UP2   no outdated gate in `processDueDeletes` or in `recomputeProtected`
//   UP3   the tick runs its maintenance before the check answers
//   UP4   any verdict but `same` marks the tab; the tick makes no check
//   UP5   no outdated gate in `recomputeProtected` (the Delete of a backup unprotects its file); no gate in `processDueDeletes` or `dailyStep`
//   UP5b  the same, and classic then deletes the file
//   UP6   no scroll padding; no footer room (with the offline sentence too); the toast doesn't hide the prompt; no focus move under a toast, or after a dialog from the prompt closes over one; the prompt moves into an open dialog; ✕ doesn't give the focus back
//   UP7   `store.idle` not awaited (v1.7.1: for the background work, which holds the save here)
//   UP7c  the user's work not waited for
//   UP7b  the dialog not waited for after the save; no offline refusal
//   UP8   the About head built only when the texts load; an `offline` verdict counted as a failure; the toast shown over another one
//   UP8b  About placed only once its texts have settled
//   UP9   `look()` with no 60 s limit; no `look()` in `lookAgain`
//   UP10  the maskable icon with the logo at 400 px; a manifest icon that is not there

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL, REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { openClassic } from '../classic/store-support.js';
import { addTask as addClassicTask } from '../classic/tasks-support.js';
import { PNG_DATA, fakes, heldCount, releaseHeld, setFake } from '../classic/inline-support.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  bar, cardOfApp, noWebGL, openCardMenu, openData, openEdit, pickFiles, realRecordIds, seedApp, seedBackup, seedList, selectMode, stampOf, storeIdle,
  taskDialog, titlesOf, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

const status500 = { match: /the server responded with a status of 500/, reason: 'the test answers a check (or ABOUT.md) with a 500 on purpose' };
const aborted = { match: /net::ERR_FAILED/, reason: 'the test aborts a check on purpose' };

guard({
  allow: (testInfo) => {
    if (testInfo.title.includes('a 500') || testInfo.title.startsWith('UP8. ')) return [status500];
    if (testInfo.title.includes('an aborted request')) return [aborted];
    return [];
  },
});

const desktopOnly = (testInfo) => test.skip(testInfo.project.name !== 'desktop', 'storage and network do not depend on the width (brief v1.7.0, Tests: the budget)');

const PERIOD_MS = 20 * 60 * 1000; // main.js' PERIOD_MS (its module boots the page when imported, so it is not imported here)
const STAMP = stampOf();
/** The rollback target's real answer (tag v1.3): a lower version with another build. */
const ROLLBACK = Object.freeze({ version: '1.3.9', build: '97bfa05cfd375592' });

const json = (value) => ({ status: 200, contentType: 'application/json', body: typeof value === 'string' ? value : JSON.stringify(value) });
/** What the route does for `version.json`. */
const ANSWERS = Object.freeze({
  own: (route) => route.fulfill(json(STAMP)),
  other: (route) => route.fulfill(json(ROLLBACK)),
  e500: (route) => route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' }),
  abort: (route) => route.abort(),
  html: (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>down</title>' }),
  array: (route) => route.fulfill(json('[]')),
  noBuild: (route) => route.fulfill(json({ version: '9.9.9' })),
  badBuild: (route) => route.fulfill(json({ version: '9.9.9', build: 'ABCDEF0123456789' })),
});

/** Answer `version.json` on a page or a context. `server.answer` picks the next answers, `server.hits` counts the requests. */
async function serveVersion(target, answer = 'own') {
  const server = { answer, hits: 0 };
  await target.route((url) => url.pathname === '/version.json', (route) => {
    server.hits += 1;
    return ANSWERS[server.answer](route);
  });
  return server;
}

/** A call on the page's `boot`, as plain data. */
const checkState = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  return (await boot).updates.state();
});
const outdatedOf = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  return (await boot).store.state().outdated;
});
const pendingSaves = (page) => page.evaluate(async () => {
  const { boot } = await import('/src/main.js');
  return (await boot).store.pending().save;
});
const lastAt = async (page) => (await checkState(page)).last?.at ?? 0;
const verdictOf = async (page) => (await checkState(page)).last?.verdict ?? null;

/** Open `/` on the seeded page, ready, its boot check answered and its load's work done. Resolves the page's time at `ready` (for `runToTick`). */
async function openReady(page) {
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const readyAt = await page.evaluate(() => Date.now());
  await expect.poll(() => verdictOf(page), 'the boot check answered').not.toBeNull();
  await storeIdle(page);
  return readyAt;
}

/** Run the fake clock just past the next tick of every page of the context (`readyAt` of the last one opened), and wait for each page's new verdict. */
async function runToTick(page, readyAt, pages = [page]) {
  const before = await Promise.all(pages.map(lastAt));
  const now = await page.evaluate(() => Date.now());
  await page.clock.runFor(PERIOD_MS - (now - readyAt) + 1000);
  for (const [i, p] of pages.entries()) await expect.poll(() => lastAt(p), 'the tick checked').toBeGreaterThan(before[i]);
  for (const p of pages) await storeIdle(p);
}

/** A focus check: past `look()`'s 60 s, then `focus`; resolves once its verdict is in. */
async function focusCheck(page) {
  await page.clock.runFor(61_000);
  const before = await lastAt(page);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => lastAt(page), 'the focus check answered').toBeGreaterThan(before);
  await storeIdle(page);
}

/** Every put, add and delete of this document's IndexedDB object stores from now on. */
const logOps = (page) => page.evaluate(() => {
  window.__ops = [];
  for (const name of ['put', 'add', 'delete']) {
    const original = IDBObjectStore.prototype[name];
    IDBObjectStore.prototype[name] = function (...args) {
      window.__ops.push(`${name} ${name === 'delete' ? args[0] : args[0]?.id}`);
      return original.apply(this, args);
    };
  }
});
const opsOf = (page) => page.evaluate(() => window.__ops);

/** Every storage entry and record but `mp.lockGen` (a lock hold writes it). */
async function storageOf(page) {
  const all = await snapshot(page);
  return { ...all, local: all.local.filter(([key]) => key !== 'mp.lockGen') };
}

const jsonKey = async (page, key) => JSON.parse((await readLocal(page, [key]))[key] ?? '[]');
const protectedIds = (page) => jsonKey(page, 'mp.protectedFiles');
const queuedIds = async (page) => (await jsonKey(page, 'mp.pendingDeletes')).map((e) => e.id);
const fileIds = async (page) => (await realRecordIds(page)).filter((id) => id.startsWith('f_'));
const backupIds = async (page, kind) => (await realRecordIds(page)).filter((id) => id.startsWith(`b_${kind}_`));

const prompt = (page) => page.locator('#update-prompt');
const promptText = (page) => page.locator('#update-prompt .update-text');
const reloadButton = (page) => prompt(page).getByRole('button', { name: UPDATE_WORDS.reload, exact: true });
const laterButton = (page) => prompt(page).getByRole('button', { name: UPDATE_WORDS.later, exact: true });
const settingsDialog = (page) => page.getByRole('dialog', { name: 'Settings', exact: true });
const aboutLine = (page) => page.locator('#settings-panel-about .about-update .hint-line');

async function openAbout(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  await page.getByRole('tab', { name: 'About', exact: true }).click();
  await expect(page.locator('#settings-panel-about .about')).toBeVisible();
  return settingsDialog(page);
}

async function closeSettings(page) {
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);
}

/** The navigations of the page's main frame from now on. */
function navigationsOf(page) {
  const seen = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) seen.push(request.url());
  });
  return seen;
}

/** 23:50 today, so that the next tick is on another local day (a `daily` is due there: the load's `pre2` is today's). */
function lateEvening() {
  const start = new Date();
  start.setHours(23, 50, 0, 0);
  return start;
}

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

// ----- UP1 -----

test('UP1. the rollback target\'s answer shows the prompt at a focus, About says it, nothing is written, and Reload reloads once @smoke', async ({ page, context }) => {
  const server = await serveVersion(context);
  await seedApp(page, 'v1-classic-shared-files');
  await page.clock.install();
  await openReady(page);
  expect(await verdictOf(page)).toBe('same');
  await expect(prompt(page)).toBeEmpty();
  await focusCheck(page);
  expect(await verdictOf(page)).toBe('same');
  await expect(prompt(page), 'the own build: no prompt').toBeEmpty();

  const before = await snapshot(page);
  server.answer = 'other';
  await focusCheck(page);
  expect(await verdictOf(page)).toBe('different');
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await expect(reloadButton(page)).toBeVisible();
  await expect(laterButton(page)).toBeVisible();
  await openAbout(page);
  await expect(aboutLine(page)).toHaveText(/^A new version is available\. Last check: .+\.$/);
  await expect(page.locator('#settings-panel-about .about-update button')).toBeVisible();
  await closeSettings(page);
  expect(await snapshot(page), 'the check, the prompt and About wrote nothing').toEqual(before);

  server.answer = 'own';
  const navigations = navigationsOf(page);
  await Promise.all([page.waitForEvent('load'), reloadButton(page).click()]);
  expect(await waitBooted(page)).toBe('ready');
  await expect.poll(() => verdictOf(page)).toBe('same');
  await expect(prompt(page), 'the own build answered: no prompt').toBeEmpty();
  expect(navigations).toHaveLength(1);
});

// ----- UP2 to UP4: the roadmap's case -----

/**
 * `real.spec` 5's profile (a delete that is due in five minutes, the clock at 23:50) with a protected id nothing holds, added after the load (whose own
 * recompute would drop it). The boot check has answered with the own build. Resolves `{ server, readyAt }`.
 */
async function openWithDueWork(page, context) {
  const server = await serveVersion(context);
  const start = lateEvening();
  await seedApp(page, 'v1-classic-shared-files', {
    files: [{ id: 'f_orphan01', text: 'orphan' }],
    local: { 'mp.pendingDeletes': JSON.stringify([{ id: 'f_orphan01', notBefore: start.getTime() + 5 * 60 * 1000 }]) },
  });
  await page.clock.install({ time: start });
  const readyAt = await openReady(page);
  await page.evaluate(() => {
    const ids = JSON.parse(localStorage.getItem('mp.protectedFiles') ?? '[]');
    localStorage.setItem('mp.protectedFiles', JSON.stringify([...ids, 'f_unheld01']));
  });
  expect(await fileIds(page)).toContain('f_orphan01');
  expect(await backupIds(page, 'daily')).toEqual([]);
  return { server, readyAt };
}

/** The tick of an outdated tab: not one IndexedDB operation, and every storage entry but `mp.lockGen` as before. */
async function tickWritesNothing(page, readyAt) {
  const before = await storageOf(page);
  await logOps(page);
  await runToTick(page, readyAt);
  expect(await verdictOf(page)).toBe('different');
  expect(await outdatedOf(page)).toBe(true);
  expect(await opsOf(page), 'no put, add or delete').toEqual([]);
  expect(await storageOf(page)).toEqual(before);
  expect(await protectedIds(page)).toContain('f_unheld01');
  expect(await queuedIds(page)).toEqual(['f_orphan01']);
}

test('UP2. a tab that has seen another build passes the 20-minute tick with no IndexedDB delete and no backup write', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const { server, readyAt } = await openWithDueWork(page, context);
  server.answer = 'other';
  await focusCheck(page);
  expect(await verdictOf(page)).toBe('different');
  expect(await outdatedOf(page)).toBe(true);
  await tickWritesNothing(page, readyAt);
});

test('UP3. a tab whose tick is the first to see the new build does not run its maintenance once more', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const { server, readyAt } = await openWithDueWork(page, context);
  expect(await outdatedOf(page)).toBe(false);
  server.answer = 'other';
  await tickWritesNothing(page, readyAt);
});

const ROWS = [
  { name: 'the own build', answer: 'own', verdict: 'same' },
  { name: 'a 500', answer: 'e500', verdict: 'failed' },
  { name: 'an aborted request', answer: 'abort', verdict: 'failed' },
  { name: 'offline', answer: 'other', offline: true, verdict: 'offline' }, // another build would mark the tab, were it asked
  { name: 'an HTML page', answer: 'html', verdict: 'failed' },
  { name: 'an empty array', answer: 'array', verdict: 'failed' },
  { name: 'an answer with no build', answer: 'noBuild', verdict: 'failed' },
  { name: 'a bad build', answer: 'badBuild', verdict: 'failed' },
];

for (const row of ROWS) {
  test(`UP4. ${row.name} leaves the maintenance running: the tick takes the daily, deletes the due file and drops the unheld id`, async ({ page, context }, testInfo) => {
    desktopOnly(testInfo);
    const { server, readyAt } = await openWithDueWork(page, context);
    server.answer = row.answer;
    if (row.offline) await context.setOffline(true);
    const hits = server.hits;
    await runToTick(page, readyAt);
    expect(await verdictOf(page), 'the tick\'s own check').toBe(row.verdict);
    if (row.offline) expect(server.hits, 'nothing was sent').toBe(hits);
    else expect(server.hits).toBe(hits + 1);
    expect(await outdatedOf(page)).toBe(false);
    await expect.poll(async () => (await backupIds(page, 'daily')).length).toBe(1);
    await expect.poll(() => fileIds(page)).not.toContain('f_orphan01');
    await expect.poll(() => protectedIds(page)).not.toContain('f_unheld01');
    expect(await queuedIds(page)).not.toContain('f_orphan01');
    await expect(prompt(page)).toBeEmpty();
  });
}

// ----- UP5, UP5b: an outdated tab beside others -----

const SHARED = 'Shares icon and attachment';

/**
 * `v1-classic-shared-files` with a `daily` from yesterday that alone holds `f_onlybackup`, and two records nothing holds (`f_orphan01`, `f_orphan02`),
 * with the clock at 23:50. `queue(start)` seeds `mp.pendingDeletes`. Resolves `{ start }`.
 */
async function seedWithBackup(page, queue = () => []) {
  const start = lateEvening();
  const { list } = await seedApp(page, 'v1-classic-shared-files', {
    files: [{ id: 'f_onlybackup', text: 'held by the backup alone' }, { id: 'f_orphan01', text: 'orphan 1' }, { id: 'f_orphan02', text: 'orphan 2' }],
    local: { 'mp.pendingDeletes': JSON.stringify(queue(start)) },
  });
  const only = item('t_only', 'Held by the backup', { attachments: [{ id: 'f_onlybackup', name: 'only.txt', type: 'text/plain' }] });
  await seedBackup(page, [{ kind: 'daily', createdAt: start.getTime() - 24 * 3600 * 1000, tasks: [...list, only] }]);
  await page.clock.install({ time: start });
  return { start };
}

/** Settings › Data › Backups: delete the seeded `daily`, then close Settings. */
async function deleteDailyBackup(page) {
  const dialog = await openData(page, 'backups');
  await dialog.locator('.backup-row').getByRole('button', { name: /^Delete Daily, / }).click();
  await page.getByRole('dialog', { name: 'Delete this backup?', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.locator('.backup-row').getByRole('button', { name: /^Delete Daily, / })).toHaveCount(0);
  await expect.poll(() => backupIds(page, 'daily')).toEqual([]);
  await closeSettings(page);
  await storeIdle(page);
}

/** Change a card's title in the task dialog. */
async function retitle(page, from, to) {
  const dialog = await openEdit(page, from);
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill(to);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

const EXPORT_WITH_FILE = JSON.stringify({
  format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-15T12:00:00.000Z',
  tasks: [{ ...item('t_imported', 'Imported with a file', { createdAt: 1700000000000 }), kind: 'task', attachments: [{ name: 'note.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,bm90ZSBib2R5Cg==' }] }],
});

test('UP5. an outdated tab beside a current one: its edit, import and deleted backup land, it unprotects nothing and leaves the maintenance to the current one', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await serveVersion(context);
  // f_orphan01 is due at the outdated tab's first tick, f_orphan02 between the current tab's tick and the one after the Reload
  await seedWithBackup(page, (start) => [
    { id: 'f_orphan01', notBefore: start.getTime() + 5 * 60 * 1000 },
    { id: 'f_orphan02', notBefore: start.getTime() + 45 * 60 * 1000 },
  ]);
  const A = page;
  const readyFirst = await openReady(A);
  const mine = await serveVersion(A, 'other'); // a page's route comes before the context's: only A is told of another build
  await focusCheck(A);
  expect(await outdatedOf(A)).toBe(true);

  const before = await protectedIds(A);
  expect(before).toContain('f_onlybackup');
  await retitle(A, SHARED, 'Edited in the outdated tab');
  const settings = await openData(A, 'import');
  const [chooser] = await Promise.all([A.waitForEvent('filechooser'), settings.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(EXPORT_WITH_FILE, 'utf8') });
  await A.locator('dialog.mp-import').getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(A.locator('dialog.mp-import')).toHaveCount(0);
  await closeSettings(A);
  await storeIdle(A);
  await deleteDailyBackup(A);

  // the outdated tab's tick, alone, with a daily to take and a file to delete: it does neither
  await A.clock.runFor(10_000); // the shadow of A's last write is taken before the log starts
  await storeIdle(A);
  await logOps(A);
  await runToTick(A, readyFirst);
  expect(await opsOf(A), 'the outdated tab does neither').toEqual([]);
  expect(await backupIds(A, 'daily'), 'no daily yet').toEqual([]);
  expect(await fileIds(A), 'the due file is still there').toContain('f_orphan01');
  expect(await queuedIds(A)).toContain('f_onlybackup');
  expect(await protectedIds(A), 'nothing lost its protection').toEqual(expect.arrayContaining(before));

  // all three landed, for another tab too
  const B = await context.newPage();
  const readyB = await openReady(B);
  expect(await outdatedOf(B)).toBe(false);
  await expect.poll(() => titlesOf(B)).toEqual(expect.arrayContaining(['Edited in the outdated tab', 'Imported with a file']));
  const imported = (await jsonKey(B, 'hw.tasks')).find((t) => t.id === 't_imported');
  expect(await fileIds(B), 'the imported file\'s record is there').toContain(imported.attachments[0].id);

  // the current tab, at its load or its tick, does what the outdated one left
  await runToTick(B, readyB, [A, B]);
  await expect.poll(async () => (await backupIds(B, 'daily')).length, 'the current tab takes the daily').toBe(1);
  await expect.poll(() => fileIds(B), 'and deletes the due file').not.toContain('f_orphan01');
  expect(await opsOf(A), 'still nothing from the outdated tab').toEqual([]);
  expect(await fileIds(B)).toEqual(expect.arrayContaining(['f_orphan02', 'f_onlybackup']));

  // after Reload the first tab does its maintenance again, alone
  await B.close();
  mine.answer = 'own';
  await Promise.all([A.waitForEvent('load'), reloadButton(A).click()]);
  expect(await waitBooted(A)).toBe('ready');
  const readyA = await A.evaluate(() => Date.now());
  await expect.poll(() => verdictOf(A)).toBe('same');
  expect(await outdatedOf(A)).toBe(false);
  await storeIdle(A);
  await runToTick(A, readyA);
  await expect.poll(() => fileIds(A)).not.toContain('f_orphan02');
  expect(await queuedIds(A)).not.toContain('f_orphan02');
});

test('UP5b. an outdated tab beside classic: what it still protects classic keeps, edits cross both ways, and its tick deletes nothing', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await serveVersion(context);
  await seedWithBackup(page);
  const readyAt = await openReady(page);
  server.answer = 'other';
  await focusCheck(page);
  expect(await outdatedOf(page)).toBe(true);

  // an icon attached and a backup deleted, in the outdated tab
  const dialog = await openEdit(page, SHARED);
  await pickFiles(page, TASK_WORDS.upload, { name: 'dot.png', mimeType: 'image/png', buffer: Buffer.from(PNG_DATA.split(',')[1], 'base64') });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  await deleteDailyBackup(page);
  expect(await protectedIds(page)).toContain('f_onlybackup');
  expect(await protectedIds(page)).not.toContain('f_orphan01');

  // classic processes a queue with a due entry for each
  await page.evaluate(() => localStorage.setItem('mp.pendingDeletes', JSON.stringify([{ id: 'f_onlybackup', notBefore: 1 }, { id: 'f_orphan01', notBefore: 1 }])));
  const classic = await openClassic(context, { base: CLASSIC_URL });
  await expect.poll(() => queuedIds(classic)).toEqual([]);
  await expect.poll(() => fileIds(classic)).not.toContain('f_orphan01');
  expect(await fileIds(classic)).toContain('f_onlybackup');

  // an edit in each lands in the other
  await addClassicTask(classic, { title: 'Added in classic' });
  await expect.poll(() => titlesOf(page)).toContain('Added in classic');
  await retitle(page, SHARED, 'Edited beside classic');
  await expect(classic.locator('.todo-item .title', { hasText: 'Edited beside classic' })).toHaveCount(1);
  await classic.close();

  await page.evaluate(() => localStorage.setItem('mp.pendingDeletes', JSON.stringify([{ id: 'f_orphan02', notBefore: 1 }])));
  await page.clock.runFor(10_000);
  await storeIdle(page);
  await logOps(page);
  await runToTick(page, readyAt);
  expect(await opsOf(page)).toEqual([]);
  expect(await fileIds(page)).toContain('f_orphan02');
  expect(await queuedIds(page)).toEqual(['f_orphan02']);
});

// ----- UP6: the prompt -----

const boxOf = (locator) => locator.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
});

/** Tab from the header's first button to the prompt; resolves how many controls it passed and the names of those the prompt overlaps. */
async function tabToPrompt(page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    document.querySelector('.app-header button').focus();
  });
  const covered = [];
  for (let n = 1; n < 500; n += 1) {
    await page.keyboard.press('Tab');
    const at = await page.evaluate(() => {
      const el = document.activeElement;
      const box = document.getElementById('update-prompt');
      if (box.contains(el)) return { done: true };
      const r = el.getBoundingClientRect();
      const p = box.getBoundingClientRect();
      const over = r.bottom > p.top && r.top < p.bottom && r.right > p.left && r.left < p.right;
      return { done: false, name: over ? (el.getAttribute('aria-label') || el.textContent.trim() || el.tagName) : null };
    });
    if (at.done) return { controls: n - 1, covered };
    if (at.name !== null) covered.push(at.name);
  }
  throw new Error('tabToPrompt: the prompt was never reached by Tab');
}

/** At the page's end, the footer's last line is above the prompt. */
async function footerClear(page, what) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const bottom = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.app-footer span')].filter((e) => e.getClientRects().length > 0).map((e) => e.getBoundingClientRect().bottom)));
  expect(bottom, `${what}: the footer's last line is above the prompt`).toBeLessThanOrEqual((await boxOf(prompt(page))).top);
}

test('UP6. the prompt keeps out of the way of a toast, a dialog, the bulk bar, narrow screens and the keyboard', async ({ page, context }) => {
  await serveVersion(context, 'other');
  const list = Array.from({ length: 12 }, (_, i) => item(`t_${i + 1}`, `Task ${i + 1}`));
  await seedList(page, list);
  await page.clock.install(); // for the toasts' lives below
  await openReady(page);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await expect(prompt(page)).toBeVisible();

  // an Undo toast over it: it hides, Ctrl+Z still undoes, and then it is back
  const menu = await openCardMenu(page, 'Task 1');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.toast').getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await expect(prompt(page)).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(cardOfApp(page, 'Task 1')).toHaveCount(1);
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(prompt(page)).toBeVisible();

  // under an open dialog: out of reach by pointer and by Tab, and the typed text stays
  await page.keyboard.press('n');
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('typed text');
  const at = await boxOf(reloadButton(page));
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('#update-prompt') !== null, [(at.left + at.right) / 2, (at.top + at.bottom) / 2]);
  expect(hit, 'a click there does not reach the prompt').toBe(false);
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.getElementById('update-prompt').contains(document.activeElement)), `Tab ${i + 1}`).toBe(false);
  }
  await expect(title).toHaveValue('typed text');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(prompt(page)).toBeVisible();

  // a toast that hides it while it holds the focus: the focus moves into the page first (Ctrl+S exports, the task dialog's Add says it added). The list
  // is named, not only "not the body": a browser takes the focus from a hidden button some time after, not at once
  const listBox = page.locator('#list');
  await reloadButton(page).focus();
  await page.keyboard.press('Control+s');
  await expect(page.locator('.toast')).toHaveCount(1);
  await expect(prompt(page)).toBeHidden();
  await expect(listBox, 'after the export\'s toast').toBeFocused();
  await page.clock.runFor(11_000);
  await expect(page.locator('.toast')).toHaveCount(0);
  await reloadButton(page).focus();
  await page.keyboard.press('n');
  await taskDialog(page).getByRole('textbox', { name: 'Title', exact: true }).fill('Added from the prompt');
  await page.keyboard.press('Enter');
  await expect(taskDialog(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(1);
  await expect(prompt(page)).toBeHidden();
  await expect(listBox, 'after the toast of an added task').toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(cardOfApp(page, 'Added from the prompt')).toHaveCount(0);
  await page.clock.runFor(11_000);
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(prompt(page)).toBeVisible();

  // a dialog opened from the prompt closes over a toast: the toast hides the prompt before the dialog can give the focus back
  await reloadButton(page).focus();
  await page.keyboard.press('n');
  await expect(taskDialog(page)).toBeVisible();
  await page.keyboard.press('Control+s');
  await expect(taskDialog(page).locator('.toast')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(taskDialog(page)).toHaveCount(0);
  await expect(prompt(page)).toBeHidden();
  await expect(listBox, 'after a dialog from the prompt closed over a toast').toBeFocused();
  await page.clock.runFor(11_000);
  await expect(page.locator('.toast')).toHaveCount(0);
  await expect(prompt(page)).toBeVisible();

  // select mode: above the bulk bar
  await selectMode(page);
  expect((await boxOf(prompt(page))).bottom, 'above the bulk bar').toBeLessThanOrEqual((await boxOf(bar(page).root)).top);
  await selectMode(page, false);

  // narrow screens: no sideways scroll, the prompt inside the window
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(size.scroll, `${width} px: no sideways scroll`).toBeLessThanOrEqual(size.client);
    const box = await boxOf(prompt(page));
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(width);
  }

  // at 390 px with a long list: every control reached by Tab is clear of it, and so is the footer at the page's end
  const passed = await tabToPrompt(page);
  expect(passed.controls, 'the Tab walk passed the list').toBeGreaterThan(40);
  expect(passed.covered, 'no focused control is under the prompt').toEqual([]);
  await footerClear(page, 'the list');
  await selectMode(page);
  expect((await tabToPrompt(page)).covered, 'select mode: no focused control is under the prompt').toEqual([]);
  await footerClear(page, 'select mode');
  await selectMode(page, false);

  // the offline sentence takes a third line: the footer still ends above it, also in select mode
  await context.setOffline(true);
  await reloadButton(page).click();
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.offline);
  await footerClear(page, 'the offline sentence');
  await selectMode(page);
  await footerClear(page, 'the offline sentence in select mode');
  await selectMode(page, false);
  await context.setOffline(false);

  // by keyboard: ✕ hides it and the focus goes back into the page
  await tabToPrompt(page);
  await expect(reloadButton(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(laterButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(prompt(page)).toBeEmpty();
  expect(await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== null), 'the focus is not lost').toBe(true);

  // and Reload is reached and pressed by keyboard
  await page.reload();
  await openReady(page);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await tabToPrompt(page);
  await expect(reloadButton(page)).toBeFocused();
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  expect(await waitBooted(page)).toBe('ready');
});

// ----- UP7, UP7b: Reload over a save -----

const checkbox = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: `Mark complete: ${title}`, exact: true });
const completedOf = async (page) => Object.fromEntries((await jsonKey(page, 'hw.tasks')).map((t) => [t.title, t.completed]));

/**
 * An outdated tab with a save on its way: the automatic copy of a first change is held in IndexedDB (and with it the `mp.tasks` lock), so the second
 * change, `Bravo` checked off, waits for it. Resolves once `store.pending()` counts the save.
 */
async function openWithSaveHeld(page, context) {
  await serveVersion(context, 'other');
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie')]);
  await fakes(page, {});
  await page.clock.install();
  await openReady(page);
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.available);
  await setFake(page, { holdComplete: true });
  await checkbox(page, 'Alpha').click();
  await expect.poll(async () => (await completedOf(page)).Alpha).toBe(true);
  await page.clock.runFor(6100); // the toast goes, and the debounced copy starts
  await expect.poll(() => heldCount(page), 'the copy\'s put is held').toBe(1);
  await expect(page.locator('.toast')).toHaveCount(0);
  await checkbox(page, 'Bravo').click();
  await expect.poll(() => pendingSaves(page)).toBe(1);
  expect((await completedOf(page)).Bravo, 'not written yet').toBe(false);
  await page.evaluate(() => { window.__sameDocument = true; });
}

const sameDocument = (page) => page.evaluate(() => window.__sameDocument === true);

test('UP7. Reload waits for a save held on a slow IndexedDB, and the change is there afterwards', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openWithSaveHeld(page, context);
  const navigations = navigationsOf(page);
  await reloadButton(page).click();
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.waiting);
  await expect(prompt(page).getByRole('button')).toHaveCount(0);
  expect(await sameDocument(page), 'no navigation before the save ends').toBe(true);
  expect(navigations).toEqual([]);
  await page.mouse.move(0, 0); // v1.7.1: the save's Undo toast holds the reload while it shows, and it comes where the pointer rests: hovered it would stay 30 s

  await Promise.all([page.waitForEvent('load'), releaseHeld(page)]);
  expect(await waitBooted(page)).toBe('ready');
  expect((await completedOf(page)).Bravo).toBe(true);
  expect(navigations).toHaveLength(1);
});

// v1.7.1 (item 5): UP7's held copy is background work, which the reload waits for by itself; here the save alone is pending.
test('UP7c. Reload waits for a save that waits for another tab\'s lock, with no other work running', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await serveVersion(context, 'other');
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  const other = await context.newPage(); // a page of the origin that holds the lock, as a slow tab would
  await other.goto(CLASSIC_URL);
  await page.clock.install();
  await openReady(page);
  await other.evaluate(() => new Promise((held) => {
    navigator.locks.request('mp.tasks', () => new Promise((release) => {
      window.__release = release;
      held();
    }));
  }));
  await checkbox(page, 'Bravo').click();
  await expect.poll(() => pendingSaves(page)).toBe(1);
  await page.evaluate(() => { window.__sameDocument = true; });
  await reloadButton(page).click();
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.waiting);
  await page.mouse.move(0, 0);
  await page.clock.runFor(5_000);
  expect(await pendingSaves(page)).toBe(1);
  expect(await sameDocument(page), 'the save holds the reload').toBe(true);

  await Promise.all([page.waitForEvent('load'), other.evaluate(() => window.__release())]);
  expect(await waitBooted(page)).toBe('ready');
  expect((await completedOf(page)).Bravo).toBe(true);
});

// Changes on purpose in v1.7.1 (item 5): a dialog no longer ends the Reload; the page reloads when it closes. (No worker here: every project but `sw` blocks them.)
test('UP7b. Reload reloads over no dialog opened while it waited, but when it closes, nor while the device is offline', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await openWithSaveHeld(page, context);
  const navigations = navigationsOf(page);

  // offline: no navigation, and it says so
  await context.setOffline(true);
  await reloadButton(page).click();
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.offline);
  await expect(prompt(page).getByRole('button')).toHaveCount(2);
  await context.setOffline(false);

  await reloadButton(page).click();
  await expect(promptText(page)).toHaveText(UPDATE_WORDS.waiting);
  await page.keyboard.press('n');
  const dialog = taskDialog(page);
  await expect(dialog).toBeVisible();
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('typed meanwhile');
  await expect(dialog.locator('.update-note'), 'not while the save runs').toHaveCount(0);

  await releaseHeld(page);
  await expect.poll(async () => (await completedOf(page)).Bravo, 'the save ends').toBe(true);
  await page.clock.runFor(35_000); // past what background work and the save's toast may hold
  await expect(dialog.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await expect(dialog).toBeVisible();
  await expect(title).toHaveValue('typed meanwhile');
  expect(await sameDocument(page), 'the page was not reloaded over the dialog').toBe(true);
  expect(navigations).toEqual([]);

  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
  expect(await waitBooted(page)).toBe('ready');
  expect(navigations).toHaveLength(1);
});

// ----- UP8, UP9: the failures and About's line -----

test('UP8. three failed checks in a row are said once, offline never counts, an Undo toast is kept, and About opens with the site down', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await serveVersion(context, 'e500');
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await page.clock.install();
  await openReady(page); // failure 1
  await focusCheck(page); // failure 2
  const failureToast = page.locator('.toast').filter({ hasText: UPDATE_WORDS.failures });
  await expect(page.locator('.toast')).toHaveCount(0);

  await context.setOffline(true);
  for (let i = 0; i < 3; i += 1) await focusCheck(page);
  expect(await verdictOf(page)).toBe('offline');
  expect((await checkState(page)).failures).toBe(2);
  await expect(page.locator('.toast')).toHaveCount(0);
  await context.setOffline(false);

  // the third failure finds an Undo toast: the toast stays, the message waits for the next one
  await page.clock.runFor(61_000);
  const menu = await openCardMenu(page, 'Alpha');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeVisible();
  const before = await lastAt(page);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => lastAt(page)).toBeGreaterThan(before);
  expect((await checkState(page)).failures).toBe(3);
  await expect(undo, 'the Undo toast is not replaced').toBeVisible();
  await expect(failureToast).toHaveCount(0);

  await page.clock.runFor(10_000);
  await expect(page.locator('.toast')).toHaveCount(0);
  await focusCheck(page); // failure 4: said now
  await expect(failureToast).toHaveCount(1);
  await page.clock.runFor(7000);
  await expect(page.locator('.toast')).toHaveCount(0);
  await focusCheck(page); // failure 5: not said again
  expect((await checkState(page)).failures).toBe(5);
  await expect(page.locator('.toast')).toHaveCount(0);

  // About, with its texts failing too
  await page.route('**/ABOUT.md', (route) => route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' }));
  await openAbout(page);
  const about = page.locator('#settings-panel-about .about');
  await expect(about.locator('.pill')).toHaveText(`v${STAMP.version}`);
  await expect(about.getByText(`Build ${STAMP.build}`, { exact: true })).toBeVisible();
  const when = await page.evaluate(async (at) => (await import('/src/ui/data-model.js')).backupWhen(at), await lastAt(page));
  await expect(aboutLine(page)).toHaveText(`${UPDATE_WORDS.failed}${when}.`);
  await expect(about.locator('.md-doc')).toHaveCount(0);
  expect(server.hits, 'the offline checks sent nothing').toBe(5);
});

test('UP8b. About never waits for its texts: with ABOUT.md and the notes unanswered it shows the version, the build, the update line and Reload', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await serveVersion(context, 'other');
  await seedList(page, [item('t_a', 'Alpha')]);
  await openReady(page);
  const asked = [];
  await page.route((url) => url.pathname === '/ABOUT.md' || url.pathname.startsWith('/version-readmes/'), (route) => { asked.push(route.request().url()); }); // never answered
  await openAbout(page);
  await expect.poll(() => asked.length, 'the texts are asked for and nothing answers').toBeGreaterThan(0);
  const about = page.locator('#settings-panel-about .about');
  await expect(about.locator('.pill')).toHaveText(`v${STAMP.version}`);
  await expect(about.getByText(`Build ${STAMP.build}`, { exact: true })).toBeVisible();
  await expect(aboutLine(page)).toHaveText(/^A new version is available\. Last check: .+\.$/);
  await expect(about.locator('.about-update button')).toBeVisible();
  await expect(about.getByRole('link', { name: 'Open classic version', exact: true })).toBeVisible();
  await expect(about.locator('.md-doc')).toHaveCount(0);
});

test('UP9. About\'s line follows the checks while it is open; a second focus within a minute sends nothing, a visible or restored page does', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  const server = await serveVersion(context);
  await seedList(page, [item('t_a', 'Alpha')]);
  await page.clock.install();
  await openReady(page);
  await openAbout(page);
  await expect(aboutLine(page)).toHaveText(/^Up to date\. Last check: .+\.$/);
  // every request the page makes is counted in the step that makes it
  await page.evaluate(() => {
    window.__checks = 0;
    const original = window.fetch;
    window.fetch = (url, options) => {
      if (String(url) === 'version.json') window.__checks += 1;
      return original(url, options);
    };
  });
  const checks = () => page.evaluate(() => window.__checks);

  server.answer = 'other';
  await focusCheck(page);
  expect(await checks()).toBe(1);
  await expect(aboutLine(page)).toHaveText(/^A new version is available\. Last check: .+\.$/);
  await expect(page.locator('#settings-panel-about .about-update button')).toBeVisible();

  await page.clock.runFor(30_000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect(await checks(), 'a second focus within a minute sends nothing').toBe(1);

  await page.clock.runFor(31_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(await checks(), 'a page that is visible again asks').toBe(2);
  await expect.poll(() => server.hits).toBe(3);

  await page.clock.runFor(61_000);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(await checks(), 'a restored page asks').toBe(3);
  await expect.poll(() => server.hits).toBe(4);
});

// ----- UP10: the manifest and the images -----

test('UP10. the manifest has no error, every icon and the logo decode, and the maskable icon keeps the logo inside its safe zone', async ({ page, context }, testInfo) => {
  desktopOnly(testInfo);
  await serveVersion(context);
  await seedList(page, []);
  await openReady(page);
  const cdp = await context.newCDPSession(page);
  const manifest = await cdp.send('Page.getAppManifest');
  expect(manifest.errors).toEqual([]);
  expect(new URL(manifest.url).pathname).toBe('/manifest.webmanifest');
  const icons = JSON.parse(manifest.data).icons;
  const files = [...icons.map((i) => ({ src: i.src, size: Number(i.sizes.split('x')[0]) })), { src: 'img/logo-140.png', size: 140 }, { src: 'img/logo-280.png', size: 280 }, { src: 'img/apple-touch-icon.png', size: 180 }];
  const widths = await page.evaluate(async (srcs) => Promise.all(srcs.map(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  })), files.map((f) => f.src));
  expect(widths).toEqual(files.map((f) => [f.size, f.size]));

  const logo = await page.locator('.app-header img.logo').boundingBox();
  expect({ width: logo.width, height: logo.height }, 'the logo\'s box').toEqual({ width: 70, height: 70 });
  await expect(page.locator('.app-header img.logo')).toHaveJSProperty('complete', true);
  expect(await page.locator('.app-header img.logo').evaluate((img) => img.naturalWidth), 'the logo is drawn').toBeGreaterThan(0);

  // Midnight's ground is #0b1220: nothing else may stand further than 205 px from the centre of the maskable icon
  const outside = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) <= 205) continue;
        const i = (y * width + x) * 4;
        if (Math.abs(data[i] - 0x0b) > 16 || Math.abs(data[i + 1] - 0x12) > 16 || Math.abs(data[i + 2] - 0x20) > 16) count += 1;
      }
    }
    return count;
  }, icons.find((i) => i.purpose === 'maskable').src);
  expect(outside, 'pixels of the maskable icon outside its safe zone').toBe(0);
});
