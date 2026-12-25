// The retire of a rollback and of the dev fault `tombstone` (v1.7.2): a browser with the app's worker meets a server whose /sw.js is
// the tombstone. Real browsers, a server of the test's own (swserver.js). Every test carries @timing (the second pass, one worker).
//
// R0 is the ground of the rollback cases: the tag v1.3 as it is, served by its own server on the port of the test (writeRef). A
// rollback deploys an old commit exactly, so nothing of this checkout may stand in for it. R1 to R3 and R7 run on that server, the others on this
// checkout's own files with the dev fault `tombstone`. "It reloaded" says nothing about the listener of src/boot/classic.js: a booted
// tab also moves 3 s after the `controllerchange`. So a case that asks about the listener stops the page's clock before the tombstone comes, or counts the
// navigation requests past the tombstone's 10 s, which are real.
//
// Every rollback case ends with `rolledBack`: no controller and no registration, v1.3's build, the tasks as they were plus what the test saved, and every
// file record a task references. A `/v1/` tab is left as it is.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   R0   writeRef writing another commit's tree; the restart keeping this checkout's server; no sentence for a clone without the tag
//   R1   a page that registers on a `different` answer; no dialog rule
//   R1b  `store.markOutdated()` a no-op
//   R1c  a failed page that answers and does not reload
//   R2   no answer; the safe path not waiting for a save
//   R3   no answer
//   R4   no `gone()`; no listener; no answer; the dialog rule left out
//   R5   `start()` not acting on a retire that came during the load
//   R6   no 30 s reload; no `S.dead` look after the load; no offline wait
//   R6c  `reloadStuck` without its `S.prompt !== null` stop
//   R7   a spent guard not looked at
//   R8   `reloadPage()` without `S.dead`, without the blur, without `inert`, without its Ctrl+Z listener, each alone
//   R9   no `gone()`; no notice rule

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TOMBSTONE_JS } from '../../../server/lib/tombstone.mjs';
import { deploy, writeRef } from '../../helpers/deploy.js';
import { guard } from '../../helpers/guard.js';
import { expect, test } from '../../helpers/swserver.js';
import { CLASSIC_URL, REAL_URL } from '../../helpers/urls.js';
import { UPDATE_WORDS } from '../../../src/ui/update-prompt.js';
import { heldCount, fakes, setFake } from '../classic/inline-support.js';
import {
  cardOfApp, noWebGL, openData, openSettingsDialog, realRecordIds, seedList, storeIdle, storedList, taskDialog, waitBooted,
} from '../app/support.js';
import {
  SABOTAGE, V13, bringTombstone, buildOf, countRegisters, countSettledUpdates, cutOff, holdDocument, holdTasksLock, item, logMessages, logOps, logTab, messagesOf,
  navigationsOf, openControlled, openReady, opsOf, outdatedOf, pendingSaves, realTime, registersAsked, releaseOnePut, rollBack, runToTick, sabotage,
  sabotageBoot, seeDeploy, seedDue, stopClock, tabLog, updatesSettled, verdictOf, waitActive, watchBoot, workerOf,
} from './support.js';

// firefox and webkit scan this folder under their own `use` (serviceWorkers: 'block' from the config): this file allows them.
test.use({ serviceWorkers: 'allow' });

const sabotaged = { match: SABOTAGE, reason: "the test makes this boot throw on purpose" };
const status500 = { match: /the server responded with a status of 500/, reason: 'R1b answers the check with a 500 on purpose' };

guard({
  allow: (testInfo) => {
    if (testInfo.title.startsWith('R1b.')) return [status500];
    if (testInfo.title.startsWith('R1c.') || testInfo.title.startsWith('R7.')) return [sabotaged];
    return [];
  },
});

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test('R0. the tag v1.3 as it is, on the same origin: its version.json, and the tombstone at /sw.js', { tag: '@timing' }, async ({ swServer }, testInfo) => {
  const origin = swServer.url;
  const read = async (file) => (await fetch(`${swServer.url}${file}`, { signal: AbortSignal.timeout(10_000) })).text();
  expect(await read('/sw.js'), 'before: this checkout serves its own worker').not.toBe(TOMBSTONE_JS);

  // A clone without the tag (a repository with none) fails with a sentence that names it.
  const bare = testInfo.outputPath('no-tag');
  fs.mkdirSync(bare);
  execFileSync('git', ['init', '--quiet'], { cwd: bare });
  await expect(writeRef(testInfo.outputPath('never'), 'cp2b', { cwd: bare })).rejects.toThrow('this clone needs the tag v1.3 (git fetch --tags)');

  const old = await writeRef(testInfo.outputPath('v13'), 'cp2b');
  await swServer.restart({ script: old.script });
  expect(swServer.url, 'the same origin').toBe(origin);
  expect(JSON.parse(await read('/version.json'))).toEqual({ version: '1.3.9', build: '97bfa05cfd375592' });
  expect(await read('/sw.js'), "v1.3 has no sw.js: its server's built-in tombstone, the one this checkout has").toBe(TOMBSTONE_JS);
});

const TASKS = Object.freeze([item('t_a', 'Alpha'), item('t_b', 'Bravo')]);

/** A list whose first task has a file, and that file. */
const WITH_FILE = Object.freeze([item('t_a', 'Alpha', { attachments: [{ id: 'f_att0001', name: 'a.txt', type: 'text/plain' }] }), item('t_b', 'Bravo')]);
const FILES = Object.freeze([{ id: 'f_att0001', name: 'a.txt', type: 'text/plain', text: 'attached' }]);

/** The end of every rollback case, for each app tab that moved: v1.3's page from the network, the data whole. */
async function rolledBack(pages, tasks) {
  for (const page of pages) {
    expect(await waitBooted(page)).toBe('ready');
    expect(await buildOf(page), "v1.3's build").toBe(V13.build);
    await storeIdle(page);
    await expect.poll(() => workerOf(page), 'no controller and no registration').toMatchObject({ controlled: false, registered: false });
    expect(await storedList(page)).toEqual(tasks);
    const records = await realRecordIds(page);
    for (const task of tasks) for (const file of task.attachments) expect(records, `the record of ${file.name}`).toContain(file.id);
  }
}

const promptOf = (page) => page.locator('#update-prompt .update-text');

/** A second or later tab of the context, ready, on a clock of its own that runs. */
async function clockTab(context) {
  const page = await context.newPage();
  await page.clock.install();
  await openReady(page);
  await storeIdle(page);
  return page;
}

test('R1. a rollback, seen by one tab\'s check: a tab with a dialog keeps its text and reloads at the close, an idle one at once, and an uncontrolled one, which hears nothing, registers nothing and gets v1.3 at its own reload', { tag: '@timing' }, async ({ page: U, context, swServer }, testInfo) => {
  test.setTimeout(150_000);
  await countRegisters(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await U.clock.install();
  await seedList(U, WITH_FILE, { files: FILES });
  // U, the first tab, registers the worker and stays uncontrolled.
  await openReady(U);
  await waitActive(U);
  const D = await clockTab(context);
  const N = await clockTab(context);
  expect((await workerOf(U)).controlled).toBe(false);
  for (const page of [D, N]) expect((await workerOf(page)).controlled).toBe(true);
  await logMessages(U);
  await D.keyboard.press('n');
  const dialog = taskDialog(D);
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('typed before the rollback');
  const went = Object.fromEntries(Object.entries({ U, D, N }).map(([name, page]) => [name, navigationsOf(page)]));
  await stopClock(D);
  await rollBack(swServer, testInfo.outputPath('v13'));

  // N's check is what meets the rollback: its answer is another build, so it asks for /sw.js
  await N.clock.runFor(61_000);
  const reloaded = N.waitForEvent('load');
  await N.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => outdatedOf(D), 'mp-retire reached D, whose clock stands').toBe(true);
  const told = Date.now();
  await reloaded;
  await expect(dialog.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await realTime(told, 15_000);
  await expect(title, 'the text is there past the 10 s of the tombstone').toHaveValue('typed before the rollback');
  expect([went.D, went.U], 'D and U did not move').toEqual([[], []]);
  expect(went.N.length, 'N reloaded once').toBe(1);

  // U: uncontrolled, never told. It asks after the retire, hears another build, and registers nothing.
  const before = await registersAsked(U);
  await seeDeploy(U);
  expect(await verdictOf(U)).toBe('different');
  await storeIdle(U);
  expect(await messagesOf(U), 'no message').toEqual([]);
  expect(await registersAsked(U), 'no register()').toBe(before);
  expect((await workerOf(U)).registered).toBe(false);
  expect(went.U).toEqual([]);

  await D.clock.resume();
  await Promise.all([D.waitForEvent('load'), D.keyboard.press('Escape')]);
  expect(went.D.length, 'at the close, once').toBe(1);
  await U.reload();
  await rolledBack([U, D, N], WITH_FILE);
});

test('R1b. a retired tab deletes and backs up nothing: the 20-minute tick with a delete and a daily due does neither while the dialog holds the tab; v1.3 then does both', { tag: '@timing' }, async ({ page: D, context, swServer }, testInfo) => {
  test.setTimeout(150_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedDue(D, WITH_FILE, { files: FILES });
  await openControlled(D);
  await storeIdle(D);
  const backups = async () => (await realRecordIds(D)).filter((id) => id.startsWith('b_daily_'));
  expect(await backups(), "yesterday's daily alone").toHaveLength(1);
  expect(await realRecordIds(D)).toContain('f_orphan01');
  // Its check fails from here on. The tab is marked by `mp-retire`, or by the `controllerchange` path 3 s later (D's clock runs): R1 and R4 prove the
  // listener, this case what a marked tab does not do.
  await D.route((url) => url.pathname === '/version.json', (route) => route.fulfill({ status: 500, contentType: 'text/plain', body: 'no' }));
  await D.keyboard.press('n');
  const title = taskDialog(D).getByRole('textbox', { name: 'Title', exact: true });
  await title.fill('typed before the rollback');
  const went = navigationsOf(D);
  await rollBack(swServer, testInfo.outputPath('v13'));
  const cdp = await context.newCDPSession(D);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.updateRegistration', { scopeURL: `${swServer.url}/` });
  // the dialog's line says that the app heard of the retire, by `mp-retire` or by that path; whether the tab is marked is what the tick below shows
  await expect(taskDialog(D).locator('.update-note')).toHaveText(UPDATE_WORDS.note);

  await D.clock.runFor(10_000); // the shadow of the load's last write is taken before the log starts
  await storeIdle(D);
  await logOps(D);
  await runToTick(D);
  expect(await verdictOf(D), "the tick's own check failed").toBe('failed');
  expect(await opsOf(D), 'no put, add or delete').toEqual([]);
  expect(await backups()).toHaveLength(1);
  expect(await realRecordIds(D)).toContain('f_orphan01');
  await expect(title).toHaveValue('typed before the rollback');
  expect(went).toEqual([]);

  await D.unroute((url) => url.pathname === '/version.json');
  await Promise.all([D.waitForEvent('load'), D.keyboard.press('Escape')]);
  await rolledBack([D], WITH_FILE);
  await expect.poll(() => realRecordIds(D), "both were due: v1.3's load deletes the record").not.toContain('f_orphan01');
  await expect.poll(backups, 'and takes the daily').toHaveLength(2);
});

test('R1c. a tab whose boot failed reloads by itself when it hears of the retire, before the 10 s of the tombstone, and boots v1.3; classic is left alone', { tag: '@timing' }, async ({ page: X, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await sabotageBoot(context);
  await countSettledUpdates(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(X, WITH_FILE, { files: FILES });
  await openControlled(X);
  const V = await context.newPage();
  await V.goto(CLASSIC_URL);
  await expect(V.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
  await sabotage(X, true);
  await X.reload();
  await expect(X.locator('#boot-fallback')).toBeVisible();
  await expect.poll(() => updatesSettled(X), "the failed tab's own look has ended").toBe(1);
  expect(await workerOf(X)).toMatchObject({ controlled: true, installing: null, waiting: null });
  await sabotage(X, false);
  await rollBack(swServer, testInfo.outputPath('v13'));
  const went = { X: navigationsOf(X), V: navigationsOf(V) };

  const loaded = X.waitForEvent('load', { timeout: 15_000 });
  const asked = await bringTombstone(X);
  await loaded;
  expect(Date.now() - asked, 'before the tombstone could navigate it').toBeLessThan(10_000);
  await realTime(asked, 15_000);
  expect(went.X.length, 'one reload').toBe(1);
  expect(went.V, 'classic: nothing').toEqual([]);
  await rolledBack([X], WITH_FILE);
});

test('R2. a save that waits for a lock a /v1/ tab holds: the tab stays past the 10 s of the tombstone, writes it, then reloads', { tag: '@timing' }, async ({ page: S, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await S.clock.install();
  await seedList(S, WITH_FILE, { files: FILES });
  await openControlled(S);
  await storeIdle(S);
  const V = await context.newPage();
  await V.goto(CLASSIC_URL);
  await expect(V.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
  const release = await holdTasksLock(V);
  await stopClock(S); // a lock wait ends at 20 s of the page's time
  await cardOfApp(S, 'Bravo').getByRole('checkbox', { name: 'Mark complete: Bravo', exact: true }).click();
  await S.mouse.move(0, 0); // the save's Undo toast would hold the reload while the pointer rested on it
  await expect.poll(() => pendingSaves(S)).toBe(1);
  await rollBack(swServer, testInfo.outputPath('v13'));
  const went = navigationsOf(S);

  await bringTombstone(S);
  await expect.poll(() => outdatedOf(S)).toBe(true);
  const told = Date.now();
  await expect(promptOf(S)).toHaveText(UPDATE_WORDS.waiting);
  await realTime(told, 12_000);
  expect(went, 'no navigation while the save waits').toEqual([]);
  expect((await storedList(S))[1].completed, 'not written yet').toBe(false);
  await release();
  await expect.poll(async () => (await storedList(S))[1].completed, 'written').toBe(true);
  expect(went, 'written first').toEqual([]);
  const saved = await storedList(S);

  const loaded = S.waitForEvent('load');
  await S.clock.resume();
  await loaded;
  expect(went.length).toBe(1);
  await rolledBack([S], saved);
});

/** An export of five tasks, each with a file of its own. */
const FIVE = JSON.stringify({
  format: 'master-procrastinator', version: 2, app: '1.3.0', exportedAt: '2026-12-15T12:00:00.000Z',
  tasks: [1, 2, 3, 4, 5].map((n) => ({
    ...item(`t_in${n}`, `Imported ${n}`, { createdAt: 1700000000000 + n }),
    kind: 'task',
    attachments: [{ name: `${n}.txt`, type: 'text/plain', dataURL: `data:text/plain;base64,${Buffer.from(`file ${n}\n`).toString('base64')}` }],
  })),
});

test('R3. an import of five files, 35 s of the page\'s time and past the 10 s of the tombstone: the tab says it waits, imports all of it, and reloads once', { tag: '@timing' }, async ({ page, swServer }, testInfo) => {
  test.setTimeout(150_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(page, TASKS);
  await fakes(page, {});
  await page.clock.install();
  await openControlled(page);
  await storeIdle(page);
  const settings = await openData(page, 'import');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), settings.getByRole('button', { name: 'Import a file…', exact: true }).click()]);
  await chooser.setFiles({ name: 'five.json', mimeType: 'application/json', buffer: Buffer.from(FIVE, 'utf8') });
  const merge = page.locator('dialog.mp-import').getByRole('button', { name: 'Merge', exact: true });
  await expect(merge).toBeVisible();
  await rollBack(swServer, testInfo.outputPath('v13'));
  await stopClock(page);
  await setFake(page, { holdComplete: 'files' });
  await merge.click();
  await expect.poll(() => heldCount(page), "the first file's put is held").toBe(1);
  const went = navigationsOf(page);

  await bringTombstone(page);
  await expect.poll(() => outdatedOf(page)).toBe(true);
  const told = Date.now();
  await expect(promptOf(page)).toHaveText(UPDATE_WORDS.waitingImport);
  for (let n = 1; n <= 5; n += 1) {
    await expect.poll(() => heldCount(page), `put ${n} is held`).toBe(1);
    await page.clock.runFor(7_000); // within the put's 10 s
    if (n === 5) await realTime(told, 12_000);
    expect(went, `no navigation during put ${n}`).toEqual([]);
    await expect(promptOf(page)).toHaveText(UPDATE_WORDS.waitingImport);
    await releaseOnePut(page);
  }
  await expect(page.locator('dialog.mp-import'), 'the import is done').toHaveCount(0);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Alpha', 'Bravo', 'Imported 1', 'Imported 2', 'Imported 3', 'Imported 4', 'Imported 5']);
  const records = await realRecordIds(page);
  for (const task of list.slice(2)) expect(records, `the record of ${task.title}`).toContain(task.attachments[0].id);
  expect(went, 'Settings is still open').toEqual([]);

  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0);
  const loaded = page.waitForEvent('load');
  await page.clock.resume();
  await loaded;
  expect(went.length, 'one reload').toBe(1);
  await rolledBack([page], list);
});

test('R4. the same build with a retired worker: Settings open, the tab stays, registers nothing and says it is ready; closing Settings reloads it once', { tag: ['@timing', '@smoke'] }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await countRegisters(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, TASKS);
  await openControlled(page);
  await storeIdle(page);
  const settings = await openSettingsDialog(page);
  const went = navigationsOf(page);

  await stopClock(page);
  await swServer.fault('tombstone', true);
  const asked = await bringTombstone(page);
  await expect.poll(() => outdatedOf(page), 'mp-retire was heard: nothing else marks the tab while its clock stands').toBe(true);
  await expect(settings.locator('.update-note')).toHaveText(UPDATE_WORDS.note);
  await expect.poll(async () => (await workerOf(page)).registered, 'the registration is gone').toBe(false);

  // The check says `same` still: that answer registers a worker in a page that has none (src/net/worker.js), but not in this one.
  await seeDeploy(page);
  expect(await verdictOf(page)).toBe('same');
  await realTime(asked, 15_000);
  expect(await registersAsked(page), 'the page registers nothing').toBe(0);
  expect((await workerOf(page)).registered, 'the retired registration stays gone').toBe(false);
  expect(went, 'past the 10 s of the tombstone: the page answered').toEqual([]);
  await expect(settings).toBeVisible();

  await page.clock.resume();
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Escape')]);
  expect(await waitBooted(page)).toBe('ready');
  expect(went.length, 'one reload').toBe(1);
  expect((await workerOf(page)).controlled, 'from the network').toBe(false);
  expect(await storedList(page)).toEqual(TASKS);
  expect(await page.evaluate(() => sessionStorage.getItem('mp.bootReload')), 'the app reloaded it, not the boot script').toBeNull();
});

/** The line (from 0) of main.js' first statement after its imports. */
function firstStatementLine() {
  const lines = fs.readFileSync(path.join(import.meta.dirname, '../../../src/main.js'), 'utf8').split('\n');
  const after = lines.findLastIndex((line) => /^import\s|^\}\s*from\s/.test(line));
  const at = lines.findIndex((line, i) => i > after && !/^\s*(\/\/.*)?$/.test(line) && !/from '[^']+';$/.test(line));
  if (after < 0 || at < 0) throw new Error('main.js: no statement after the imports');
  return at;
}

test('R5. a retire while the page loads: heard once the module has run, one reload before the 10 s of the tombstone and no more, the data whole', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(page, WITH_FILE, { files: FILES });
  await openControlled(page);
  await storeIdle(page);

  const cdp = await context.newCDPSession(page);
  const states = [];
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => states.push(...versions.map((v) => v.status)));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('Debugger.enable');
  const { breakpointId } = await cdp.send('Debugger.setBreakpointByUrl', { urlRegex: '/src/main\\.js$', lineNumber: firstStatementLine(), columnNumber: 0 });
  const paused = new Promise((resolve) => { cdp.once('Debugger.paused', resolve); });
  let went;
  let activating;
  try {
    page.reload().catch(() => {});
    await paused;
    went = navigationsOf(page); // the reload's own request is past
    await swServer.fault('tombstone', true);
    states.length = 0;
    await cdp.send('ServiceWorker.updateRegistration', { scopeURL: `${swServer.url}/` });
    await expect.poll(() => states, 'the tombstone is activating').toContain('activating');
    activating = Date.now();
    await realTime(activating, 3_000);
    expect(went).toEqual([]);
  } finally {
    await cdp.send('Debugger.removeBreakpoint', { breakpointId });
    await cdp.send('Debugger.resume').catch(() => {}); // not paused: the test failed before the pause
  }
  await expect.poll(() => went.length, { message: 'the page reloads itself', timeout: 9_000 }).toBe(1);
  expect(Date.now() - activating, 'before the tombstone could navigate it').toBeLessThan(10_000);
  await realTime(activating, 15_000);
  expect(went.length, 'and no more').toBe(1);
  expect(await waitBooted(page)).toBe('ready');
  // The new page hears the same build from the server and may register the fault's tombstone once more, which retires itself.
  await expect.poll(() => workerOf(page), 'uncontrolled').toMatchObject({ controlled: false, registered: false });
  expect(await storedList(page)).toEqual(WITH_FILE);
  expect((await realRecordIds(page))).toContain('f_att0001');
});

/**
 * A tab that loads while a `/v1/` tab (V) holds the lock, told of a retire: L has sent `mp-boot`, its load waits, its clock stands. The seen keys are gone by
 * then, so a load that went on would show "Welcome". Resolves `{ L, release, went }`.
 */
async function loadingUnderRetire(V, context, swServer, dest) {
  await watchBoot(context);
  await logTab(context);
  await deploy(swServer, dest);
  await seedList(V, TASKS);
  await openControlled(V);
  await V.goto(CLASSIC_URL);
  await expect(V.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
  const release = await holdTasksLock(V);
  await V.evaluate(() => {
    localStorage.removeItem('mp.welcomed');
    localStorage.removeItem('mp.lastSeenVersion');
  });
  const L = await context.newPage();
  await L.clock.install();
  await L.goto(REAL_URL);
  await L.waitForFunction(() => window.__booted === true);
  expect(await L.evaluate(() => [document.documentElement.dataset.mpBoot, navigator.serviceWorker.controller !== null])).toEqual(['booting', true]);
  await stopClock(L);
  await swServer.fault('tombstone', true);
  await bringTombstone(V);
  await L.waitForFunction(() => window.__retired === true);
  return { L, release, went: navigationsOf(L) };
}

/** What `watchBoot` and `logTab` noted in the tab's first document. */
const firstDocument = async (page) => {
  const log = await tabLog(page);
  const next = log.findIndex(([what], i) => i > 0 && what === 'document');
  return log.slice(0, next);
};

test('R6. a load that waits for another tab\'s lock reloads itself 30 s after the retire, and the page it leaves never gets ready and opens no dialog', { tag: '@timing' }, async ({ page: V, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const { L, release, went } = await loadingUnderRetire(V, context, swServer, testInfo.outputPath('b0'));
  const hold = await holdDocument(L);
  await L.clock.runFor(29_000);
  await L.waitForTimeout(500);
  expect(went, 'nothing before the 30 s').toEqual([]);
  const ran = L.clock.runFor(1_500);
  await expect.poll(() => went.length, 'one reload').toBe(1);
  await hold.requested;

  // the lock is free while the new document is on its way: the old page's load ends
  await release();
  await V.waitForTimeout(5_000);
  const loaded = L.waitForEvent('load');
  hold.release();
  await loaded;
  await ran.catch(() => {}); // the old document's clock is gone with it
  expect(await waitBooted(L)).toBe('ready');
  const old = await firstDocument(L);
  expect(old.filter(([what, detail]) => what === 'dialog' || detail === 'ready'), 'the old page: never ready, no dialog').toEqual([]);
  expect((await tabLog(L)).filter(([what]) => what === 'document'), 'two documents').toHaveLength(2);
  expect(went.length).toBe(1);
  expect(await storedList(L)).toEqual(TASKS);
});

test('R6b. the same while offline: no reload at 30 s, one when the connection is back', { tag: '@timing' }, async ({ page: V, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const { L, release, went } = await loadingUnderRetire(V, context, swServer, testInfo.outputPath('b0'));
  const online = await cutOff(L);
  await L.clock.runFor(30_500);
  await L.waitForTimeout(1_500);
  expect(went, 'offline: the reload would bring the browser\'s error page').toEqual([]);
  const loaded = L.waitForEvent('load');
  await online();
  await expect.poll(() => went.length, 'one reload, at `online`').toBe(1);
  await loaded;
  await release();
  expect(await waitBooted(L)).toBe('ready');
  expect(went.length, 'one reload').toBe(1);
  expect(await storedList(L)).toEqual(TASKS);
});

test('R6c. a load that ends before the 30 s is left to the safe path: nothing reloads at 30 s, and its first-load dialog stays', { tag: '@timing' }, async ({ page: V, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  const { L, release, went } = await loadingUnderRetire(V, context, swServer, testInfo.outputPath('b0'));
  await release();
  const welcome = L.locator('dialog.mp-welcome[open]'); // it holds the safe path
  await expect(welcome).toBeVisible();
  await expect(L.locator('html')).toHaveAttribute('data-mp-boot', 'ready');
  await L.clock.runFor(30_500).catch(() => {}); // a reload would take the document's clock with it
  await L.waitForTimeout(2_000);
  expect(went, 'the load has its prompt: the 30 s reload is off').toEqual([]);
  await expect(welcome).toBeVisible();
});

test('R7. a tab whose boot failed and whose one reload is spent does not answer: the tombstone navigates it after 10 s, once, to v1.3', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await sabotageBoot(context);
  await countSettledUpdates(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(page, WITH_FILE, { files: FILES });
  await openControlled(page);
  await page.evaluate(() => sessionStorage.setItem('mp.bootReload', '1'));
  await sabotage(page, true);
  await page.reload();
  await expect(page.locator('#boot-fallback')).toBeVisible();
  await expect.poll(() => updatesSettled(page), "the failed tab's own look has ended").toBe(1);
  await sabotage(page, false);
  await rollBack(swServer, testInfo.outputPath('v13'));
  const went = navigationsOf(page);

  const loaded = page.waitForEvent('load', { timeout: 20_000 });
  const asked = await bringTombstone(page);
  await loaded;
  expect(Date.now() - asked, 'by the tombstone, after its wait').toBeGreaterThanOrEqual(10_000);
  await page.waitForTimeout(5_000);
  expect(went.length, 'once').toBe(1);
  await rolledBack([page], WITH_FILE);
});

// Between `location.reload()` and the new document the browser leaves the old page usable. The focus is on ⚙️, not on ＋ New: its press asks `S.dead` too, so
// it would not show that the focused button is left. An Undo toast is still there: the pointer rests on it, which stops its clock, so the reload comes when
// the safe path gives up on it, 30 s of the page's time after the retire.
test('R8. from the reload on the page takes no input: Ctrl+Z leaves a held Undo toast\'s task, Enter on the focused button, `N`, a click on ＋ New, on a card and on ⚙️ open nothing; then the new page', { tag: '@timing' }, async ({ page, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await logTab(context);
  await deploy(swServer, testInfo.outputPath('b0'));
  await page.clock.install();
  await seedList(page, TASKS);
  await openControlled(page);
  await storeIdle(page);
  const other = await context.newPage(); // a page of the origin that runs no app, for the lock
  await other.goto(`${REAL_URL}version.json`);
  await cardOfApp(page, 'Bravo').getByRole('checkbox', { name: 'Mark complete: Bravo', exact: true }).click();
  await page.locator('.toast').getByRole('button', { name: 'Undo', exact: true }).hover();
  await storeIdle(page);
  const done = await storedList(page);
  expect(done[1].completed).toBe(true);
  await page.evaluate(() => sessionStorage.removeItem('__tabLog')); // the check-off's own press
  const button = page.getByRole('button', { name: 'Open settings', exact: true });
  const spots = [];
  for (const target of [page.locator('#new-button'), cardOfApp(page, 'Alpha').getByRole('heading'), button]) {
    const box = await target.boundingBox();
    spots.push([box.x + box.width / 2, box.y + box.height / 2]);
  }
  await button.focus();
  await expect(button).toBeFocused();
  expect(await tabLog(page), 'nothing yet').toEqual([]);

  // The new document waits until the old page has had its input.
  const hold = await holdDocument(page);
  const went = navigationsOf(page);
  const loaded = page.waitForEvent('load');
  await swServer.fault('tombstone', true);
  await bringTombstone(page);
  await expect(promptOf(page), 'mp-retire reached the app').toHaveText(UPDATE_WORDS.ready);
  expect(went, 'the held toast holds the reload').toEqual([]);
  const ran = page.clock.runFor(31_000);
  await hold.requested;
  await page.keyboard.press('Enter'); // first: in time, `inert` takes the focus from the button by itself
  await page.keyboard.press('Control+z');
  // An Undo writes only once it has the lock, and the unload could drop it unseen. The lock is granted in the order it is asked for, so once another page has
  // had it, an Undo of the old page has had it too. (The old page itself can't be asked: it is between two documents.)
  await (await holdTasksLock(other))();
  await page.keyboard.press('n');
  for (const [x, y] of spots) await page.mouse.click(x, y);
  hold.release();
  await loaded;
  await ran.catch(() => {}); // the old document's clock is gone with it
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  const log = await tabLog(page);
  expect(log.filter(([what]) => what === 'key' || what === 'press').map(([what, detail]) => what + detail), 'the old page got the input').toEqual(['keyEnter', 'keyControl', 'keyz', 'keyn', 'press', 'press', 'press']);
  expect(log.filter(([what]) => what === 'dialog'), 'and opened nothing').toEqual([]);
  expect(await storedList(page), 'Ctrl+Z ran no Undo').toEqual(done);
  expect(went.length).toBe(1);
  await expect(page.locator('dialog')).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(page.locator('dialog[open]'), 'the new page takes input').toHaveCount(1);
});

test('R9. the two tabs that stay: one with "An older tab replaced your tasks" says a new version is available, an offline one says it is offline; each reloads at a press', { tag: '@timing' }, async ({ page: F, context, swServer }, testInfo) => {
  test.setTimeout(120_000);
  await deploy(swServer, testInfo.outputPath('b0'));
  await seedList(F, TASKS);
  await openControlled(F);
  await storeIdle(F);
  const V = await context.newPage();
  await V.goto(CLASSIC_URL);
  await expect(V.locator('.todo-item .title', { hasText: 'Alpha' })).toHaveCount(1);
  // as classic 1.0 writes: the list alone, without its seal
  await V.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('hw.tasks'));
    list[0].title = 'Alpha, from an older tab';
    localStorage.setItem('hw.tasks', JSON.stringify(list));
  });
  const foreign = (page) => page.evaluate(async () => (await (await import('/src/main.js')).boot).store.state().notices.some((n) => n.kind === 'foreign'));
  await expect.poll(() => foreign(F), 'F has the notice').toBe(true);
  await storeIdle(F);
  const I = await context.newPage(); // opened afterwards: it has no notice
  await openReady(I);
  await storeIdle(I);
  expect(await foreign(I)).toBe(false);
  const stored = await storedList(I);
  const online = await cutOff(I);
  const went = { F: navigationsOf(F), I: navigationsOf(I) };

  await swServer.fault('tombstone', true);
  await bringTombstone(F);
  await expect.poll(() => outdatedOf(F)).toBe(true);
  const told = Date.now();
  await expect(promptOf(F)).toHaveText(UPDATE_WORDS.available);
  await expect(promptOf(I)).toHaveText(UPDATE_WORDS.offline);
  await realTime(told, 15_000);
  expect(went, 'both answered, and both stay').toEqual({ F: [], I: [] });
  await expect(promptOf(F)).toHaveText(UPDATE_WORDS.available);
  await expect(promptOf(I)).toHaveText(UPDATE_WORDS.offline);

  const press = (page) => Promise.all([page.waitForEvent('load'), page.locator('#update-prompt').getByRole('button', { name: UPDATE_WORDS.reload, exact: true }).click()]);
  await press(F);
  expect(await waitBooted(F)).toBe('ready');
  expect((await workerOf(F)).controlled, 'from the network').toBe(false);
  await online();
  await press(I);
  expect(await waitBooted(I)).toBe('ready');
  // What is left of a registration is not asked: this server's tombstone is served beside the same build, so F registers it, and while I is still controlled that
  // brings the retired registration back, for I's new page too. A rollback's page hears another build and registers nothing (R1).
  for (const [name, page] of Object.entries({ F, I })) {
    expect(went[name], `${name} reloaded once, at the press`).toHaveLength(1);
    expect(await storedList(page)).toEqual(stored);
  }
});
