// The switch-over's e2e (v1.3.9, Part 5, tests S1 to S8; S9 is firstload-fixtures.spec.js, S10 switch-over-fault.spec.js): the root is the new app in real
// mode, classic lives at /v1/, and a browser that chose classic is sent there by src/boot/classic.js before anything loads. Roadmap section 7 "Switch-over"
// (the E2E bullets of the A12 patch, the rollback and the parity table), D26.
//
// What each test pins (the brief's Tests; every one is shown failing once on the mutation named, in a scratch copy, never committed; the progress Log names them):
//   S1   (desktop) the choice saved by classic 1.1 itself (the cp1 copy, /__dev/ref/cp1/): the next visit of the root lands on /v1/ and writes NOTHING (every
//        localStorage key, every masterProcrastinator record, and mpPreview's existence, version, kv and files; `snapshot(page)`, `isolationDiff`), measured with
//        /v1/ answered once by a static page; then, unrouted, the root lands on classic itself. S1b: a stored 'true' is not the choice.
//        Mutations: the boot script removed; `=== '1'` relaxed to truthy (S1b); the snapshot without its `preview` section.
//   S2   the leaving guard: a boot script that sets the marker and does not navigate: boot resolves `leaving`, the fallback shows, the page touched no
//        localStorage method, no indexedDB.open, databases or deleteDatabase, and no navigator.locks.request; the snapshot is unchanged.
//        Mutations: the guard removed from `start()`; the guard after `theme.attach(local)`.
//   S3   with the choice on, `?v2` boots the new app, a reload stays, the key stays '1'; About's switch is on; turning it off removes the key and the
//        root then stays. S3n (@smoke, every engine): '1' sends the root to /v1/, `?v2` stays at / (also after a reload), the key is still '1'.
//        Mutation: `?v2` not checked in the boot script.
//   S4   About: the switch on writes '1' and nothing else, the classic link lands on /v1/, the next root visit too; S4a the same on a read-only store (an
//        unreadable hw.tasks); S4b on a first-load read-only store (the safety backup could not be saved): the notice, its classic link, the switch writes
//        '1', nothing of the first load is written, the next visit bounces. Mutations: the switch not written on change; the switch gated by the store state.
//   S5   a failed module load (the module aborted): the fallback shows and its link lands on /v1/. Mutation: the fallback's link `./`. v1.7.2: its Reload
//        link loads the page again. Mutation: the link to `#`.
//   S5n  (fix1, P9-1; @smoke) JavaScript off at the root: the noscript text and #boot-fallback's links are visible, the first one's path is /v1/ and
//        (v1.7.2) the second one's is the page's own. Mutation: the fallback hidden by CSS.
//   S6   (desktop) the old root's /js/app.js and /css/styles.css are 404. Mutation: js/ back in SITE with its file.
//   S7   classic at /v1/ and the new app at / side by side: an edit in one shows in the other without a reload. Mutation: a v2 page that hears no `storage` event.
//   S8   (desktop) the rollback: classic 1.1 (the cp1 copy) over a profile the new app wrote boots fully, shows every item, saves a rename and keeps the v2
//        fields, never navigates and leaves `mp.classic` as it was ('1' and absent); S8c: a file only a backup holds is kept by classic 1.1's queue processor.
//        Mutations: a wrong seal written by the new app; `mp.protectedFiles` not written.
//   S11  (v1.7.2, desktop) a browser without the service worker API: the app boots and the redirect works, with a clean console. Mutation: the boot script
//        naming `navigator.serviceWorker` without a look, outside its `try`.
//   S11b (v1.7.2) the fallback's Reload link keeps `?v2` for a browser that chose classic, and really reloads. Mutation: the link to `/`.
//
// Only S3n and S5n are tagged @smoke, so they are the only tests that run in firefox and webkit (WebKit stores no Blob in IndexedDB here, and they write none).

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { isolationDiff } from '../../helpers/isolation-diff.js';
import { REAL_URL, SEED_URL, V1_URL, withQuery } from '../../helpers/urls.js';
import { ALWAYS_CLASSIC_TEXT } from '../../../src/ui/settings/about.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { LOADED, cardOf, countQuestions, noWebGL as noWebGLPage, openClassic, questionsAsked, renameIn, storedTasks } from '../classic/store-support.js';
import { fakes } from '../classic/inline-support.js';
import { waitForLoaded } from '../classic/ready.js';
import {
  cardOfApp, cardTitles, noWebGL, openCardMenu, openEdit, pickFiles, realRecordIds, seedApp, seedKeys, seedList, seedPreviewDb, seenLocal, storeIdle, storedList, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

// S5 and S11b abort the module on purpose, and the browser logs the failed request.
guard({
  allow: (testInfo) => (/^S(5|11b)/.test(testInfo.title)
    ? [{ match: /net::ERR_FAILED/, kind: 'console.error', reason: 'S5 and S11b block the module on purpose' }]
    : []),
});

const KEY = 'mp.classic';
const FIXTURE = 'v1-classic-shared-files';
const STUB = '<!doctype html><meta charset="utf-8"><title>v1 stub</title><p>stub</p>';

const stored = async (page) => (await readLocal(page, [KEY]))[KEY] ?? null;

/** The origin's storage as `snapshot` reads it, on a page of its own (a blank page of the origin that is closed again): no app runs there. */
async function snapshotOf(context) {
  const probe = await context.newPage();
  const pattern = `**${SEED_URL}`;
  await probe.route(pattern, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>snapshot</title>' }));
  try {
    await probe.goto(SEED_URL);
    return await snapshot(probe);
  } finally {
    await probe.close();
  }
}

/** Classic 1.1 from tag v1.1 (the cp1 ref copy, no CSP, never redirecting), without WebGL unless `webgl`, loaded. */
async function openCp1(context, { webgl = false } = {}) {
  const page = await context.newPage();
  if (!webgl) await noWebGLPage(page);
  await page.goto('/__dev/ref/cp1/');
  await waitForLoaded(page);
  return page;
}

/** In classic 1.1 (or the patched /v1/): open Settings and pick a version-choice radio by its label. */
async function chooseIn(classic, label) {
  await classic.locator('#settingsBtn').click();
  await expect(classic.locator('#settingsModal')).toBeVisible();
  await classic.locator('label', { hasText: label }).click();
}

/** Seed the S1 profile: tasks and files, the preview's copy (a `mpPreview` as a user of CP-2a has), no seen key. */
async function seedPreviewProfile(page, local = {}) {
  const { list } = await seedApp(page, FIXTURE, { seen: false, local });
  await seedPreviewDb(page, { kv: { 'hw.tasks': JSON.stringify(list.slice(0, 1)), 'preview.copiedAt': '1766000000000' }, files: [{ id: 'f_prevfile1', name: 'p.txt', type: 'text/plain', text: 'preview file' }] });
  return list;
}

/** The root visit that must end at classic: waits for the redirect (the document that bounces never fires `load`). */
async function visitRoot(page, url = REAL_URL) {
  await page.goto(url);
  await page.waitForURL((u) => u.pathname === V1_URL);
}

/** The root, booted `ready`. */
async function openReal(page, url = REAL_URL) {
  await page.goto(url);
  expect(await waitBooted(page)).toBe('ready');
}

async function openAbout(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(dialog).toBeVisible();
  await page.getByRole('tab', { name: 'About', exact: true }).click();
  const choice = dialog.getByRole('switch', { name: ALWAYS_CLASSIC_TEXT, exact: true });
  await expect(choice).toBeVisible();
  return { dialog, choice };
}

const here = (page) => new URL(page.url());

// ===== S1 =====

test('S1. the choice saved by classic 1.1 sends the root to /v1/ and the visit writes nothing (mpPreview included); unrouted, the root lands on classic', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  const list = await seedPreviewProfile(page);

  // classic 1.1's own radio saves the choice
  const cp1 = await openCp1(context);
  await expect(cp1.locator('.todo-item')).toHaveCount(list.length);
  await chooseIn(cp1, 'Stay on 1.1');
  expect(await stored(cp1)).toBe('1');
  await cp1.close();

  const before = await snapshotOf(context);
  expect(before.preview, 'the profile has a preview copy').not.toBeNull();
  expect(before.local.map(([k]) => k), 'no first-load key yet').not.toContain('hw.schema');

  // /v1/ answered once by a static page, so the diff measures only the root's own visit
  await page.route('**/v1/', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: STUB }), { times: 1 });
  await visitRoot(page);
  await expect(page).toHaveTitle('v1 stub');
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-mp-leaving')), 'the page that was left carried no app').toBe(false);
  const after = await snapshotOf(context);
  expect(isolationDiff(before, after), 'the root visit wrote nothing').toEqual([]);
  const keys = after.local.map(([k]) => k);
  for (const name of ['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lastSeenVersion', 'mp.welcomed']) expect(keys, name).not.toContain(name);
  expect((after.db?.records ?? []).filter((r) => r.id.startsWith('b_')), 'no backup record').toEqual([]);
  expect(after.preview.records.some((r) => r.id === 'preview.deleteAfter'), 'no deletion date for the preview copy').toBe(false);

  // the same profile without the route: the root lands on classic itself
  await page.unroute('**/v1/');
  await page.goto(REAL_URL);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
  await expect(page.locator('.todo-item')).toHaveCount(list.length);
  expect(await stored(page)).toBe('1');
});

test('S1b. a stored \'true\' is not the choice: the root stays the new app and leaves the key as it is', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  await seedApp(page, FIXTURE, { local: { [KEY]: 'true' } });
  await openReal(page);
  expect(here(page).pathname).toBe(REAL_URL);
  expect(await stored(page)).toBe('true');
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-mp-leaving'))).toBe(false);
});

// ===== S2 =====

test('S2. a page that is leaving boots `leaving` and touches nothing: no storage call, no database, no lock', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop' && testInfo.project.name !== 'tablet', 'one run per layout family is enough');
  await seedApp(page, FIXTURE, { seen: false });
  const before = await snapshotOf(context);

  // the routed boot script only sets the marker (it makes no localStorage call and does not navigate)
  await page.route('**/src/boot/classic.js', (route) => route.fulfill({
    status: 200,
    contentType: 'text/javascript; charset=utf-8',
    body: "document.documentElement.setAttribute('data-mp-leaving', '');\n",
  }));
  // the spy: any Storage method, any indexedDB.open, databases or deleteDatabase, any navigator.locks.request or query
  await page.addInitScript(() => {
    const calls = (window.__calls = []);
    const wrap = (proto, names, label) => {
      if (!proto) return;
      for (const name of names) {
        const original = proto[name];
        if (typeof original !== 'function') continue;
        proto[name] = function (...args) {
          calls.push(`${label}.${name}`);
          return original.apply(this, args);
        };
      }
    };
    wrap(Storage.prototype, ['getItem', 'setItem', 'removeItem', 'clear', 'key'], 'Storage');
    wrap(IDBFactory.prototype, ['open', 'databases', 'deleteDatabase'], 'indexedDB');
    wrap(typeof LockManager === 'undefined' ? null : LockManager.prototype, ['request', 'query'], 'locks');
  });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('leaving');
  expect(await page.evaluate(async () => (await (await import('/src/main.js')).boot).status)).toBe('leaving');
  await expect(page.locator('#boot-fallback')).toBeVisible();
  await expect(page.locator('#boot-fallback')).toContainText('open the classic version');
  expect(await page.evaluate(() => window.__calls), 'no storage call, no database call, no lock request').toEqual([]);
  expect(isolationDiff(before, await snapshotOf(context))).toEqual([]);
});

// ===== S3 =====

test('S3. with the choice on, ?v2 boots the new app and a reload stays; About shows the switch on, off removes the key, and the root then stays', async ({ page }, testInfo) => {
  await seedApp(page, FIXTURE, { local: { [KEY]: '1' } });
  await openReal(page, withQuery(REAL_URL, 'v2'));
  expect(here(page).pathname).toBe(REAL_URL);
  expect(here(page).searchParams.has('v2')).toBe(true);
  expect(await stored(page)).toBe('1');
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(here(page).pathname).toBe(REAL_URL);
  expect(here(page).searchParams.has('v2'), 'the address keeps ?v2').toBe(true);
  expect(await stored(page)).toBe('1');

  const { dialog, choice } = await openAbout(page);
  await expect(choice).toBeChecked();
  await choice.click();
  await expect(choice).not.toBeChecked();
  await expect.poll(() => stored(page)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // the key is gone: the plain root stays the new app
  await openReal(page);
  expect(here(page).pathname).toBe(REAL_URL);
  expect(here(page).search).toBe('');
  expect(await stored(page)).toBeNull();
});

test('S3n. with the choice on, the root lands on /v1/; ?v2 stays at / (also after a reload) and the key stays @smoke', async ({ page }) => {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...seenLocal(), [KEY]: '1' } });
  await page.goto(REAL_URL);
  await page.waitForURL((u) => u.pathname === V1_URL);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
  expect(await stored(page)).toBe('1');

  await page.goto(withQuery(REAL_URL, 'v2'));
  expect(await waitBooted(page)).toBe('ready');
  expect(here(page).pathname).toBe(REAL_URL);
  expect(here(page).searchParams.has('v2')).toBe(true);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(here(page).pathname).toBe(REAL_URL);
  expect(here(page).searchParams.has('v2')).toBe(true);
  expect(await stored(page)).toBe('1');
});

// ===== S4 =====

test('S4. About: the switch on writes \'1\' and nothing else, "Open classic version" lands on /v1/, and so does the next visit of the root', async ({ page, context }, testInfo) => {
  await seedApp(page, FIXTURE);
  await openReal(page);
  await storeIdle(page);
  const { dialog, choice } = await openAbout(page);
  await expect(choice).not.toBeChecked();
  await expect(choice).toBeEnabled();
  const before = await snapshotOf(context);
  await choice.click();
  await expect(choice).toBeChecked();
  await expect.poll(() => stored(page)).toBe('1');
  expect(isolationDiff(before, await snapshotOf(context)), 'the switch writes the key and nothing else').toEqual([`localStorage key added: ${KEY}`]);
  expect(here(page).pathname, 'the switch never navigates').toBe(REAL_URL);

  // the link in the same block
  await dialog.getByRole('link', { name: 'Open classic version', exact: true }).click();
  await page.waitForURL((u) => u.pathname === V1_URL);
  await waitForLoaded(page);
  expect(await stored(page)).toBe('1');

  // the next visit of the root
  await visitRoot(page);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
});

test('S4a. the switch works on a read-only store: an unreadable hw.tasks stays byte for byte, the key is written and the next visit lands on /v1/', async ({ page }, testInfo) => {
  const RAW = '[{"id":"t_trunc001","title":"cut off"';
  await seedKeys(page, { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': RAW });
  await openReal(page);
  await expect(page.locator('#notices [data-notice="read-only"]')).toBeVisible();
  const { choice } = await openAbout(page);
  await expect(choice).toBeEnabled();
  await expect(choice).not.toBeChecked();
  await choice.click();
  await expect(choice).toBeChecked();
  await expect.poll(() => stored(page)).toBe('1');
  expect((await readLocal(page, ['hw.tasks']))['hw.tasks'], 'the unreadable list is untouched').toBe(RAW);
  await visitRoot(page);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
});

test('S4b. the first load could not save its safety backup (read-only): the notice, its classic link, the switch writes \'1\' and nothing of the first load is written', async ({ page, context }, testInfo) => {
  await seedApp(page, FIXTURE);
  await fakes(page, { putFail: 'backups' });
  const before = await snapshotOf(context);
  await openReal(page);
  const notice = page.locator('#notices [data-notice="read-only"]');
  await expect(notice.locator('.notice-text')).toContainText("Couldn't save the safety backup the new version makes before its first change");
  const link = notice.getByRole('link', { name: 'Open the classic version', exact: true });
  await expect(link).toHaveAttribute('href', 'v1/');
  const afterLoad = await snapshotOf(context);
  // the load's own bookkeeping: the lock generation, and the protected set that `createBackup` fills BEFORE its put fails (protection first, §4.8)
  expect(isolationDiff(before, afterLoad), 'the failed first load wrote only the lock generation and the protected set').toEqual(['localStorage key added: mp.lockGen', 'localStorage key added: mp.protectedFiles']);
  expect(afterLoad.local.map(([k]) => k)).not.toContain('hw.schema');
  expect(afterLoad.local.map(([k]) => k)).not.toContain('mp.lastBackupBuild');
  expect((await realRecordIds(page)).filter((id) => id.startsWith('b_pre2'))).toEqual([]);

  // the notice's own link
  await link.click();
  await page.waitForURL((u) => u.pathname === V1_URL);
  await waitForLoaded(page);
  expect(await stored(page), 'the link is not the choice').toBeNull();

  // back to the new app (the key is absent, so the root stays): the switch is enabled and writes the key only
  await openReal(page);
  await expect(page.locator('#notices [data-notice="read-only"]')).toBeVisible();
  const { choice } = await openAbout(page);
  await expect(choice).toBeEnabled();
  await choice.click();
  await expect.poll(() => stored(page)).toBe('1');
  expect(isolationDiff(afterLoad, await snapshotOf(context)), 'the switch writes the key and nothing else').toEqual([`localStorage key added: ${KEY}`]);

  await visitRoot(page);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
});

// ===== S5 =====

test('S5. a failed module load shows the fallback, and its link lands on /v1/', async ({ page }) => {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  await page.route('**/src/main.js', (route) => route.abort());
  await page.goto(REAL_URL);
  const fallback = page.locator('#boot-fallback');
  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText('The new version is loading. If nothing happens, open the classic version.');
  expect(await page.evaluate(() => document.documentElement.dataset.mpBoot), 'the module never ran').toBe('booting');
  const [again] = await Promise.all([
    page.waitForRequest((request) => request.isNavigationRequest()),
    fallback.getByRole('link', { name: 'Reload', exact: true }).click(),
  ]);
  expect(new URL(again.url()).pathname, 'v1.7.2: Reload loads the page again').toBe(REAL_URL);
  await expect(fallback).toBeVisible();
  await fallback.getByRole('link', { name: 'open the classic version', exact: true }).click();
  await page.waitForURL((u) => u.pathname === V1_URL);
  await waitForLoaded(page);
  expect(here(page).pathname).toBe(V1_URL);
  expect(await stored(page), 'the link is not the choice').toBeNull();
});

// ===== S5n (fix1, P9-1): the root with JavaScript off =====

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('S5n. the root with JavaScript off shows the noscript text and the fallback links, to /v1/ and to the page itself @smoke', async ({ page }) => {
    // No script runs, so there is no boot, no storage and no redirect: the page is the static shell (the retired preview.spec.js 7b, at the root).
    await page.goto(REAL_URL);
    // (Playwright's text matching skips <noscript> content, so the paragraph inside it is addressed by its element.)
    await expect(page.locator('noscript p')).toBeVisible();
    await expect(page.locator('noscript p')).toHaveText('The new version needs JavaScript.');
    // Changes on purpose in v1.7.2 (item 6): two links.
    await expect(page.locator('#boot-fallback a')).toHaveText(['open the classic version', 'Reload']);
    for (const link of await page.locator('#boot-fallback a').all()) await expect(link).toBeVisible();
    expect(await page.locator('#boot-fallback a').evaluateAll((links) => links.map((a) => new URL(a.href).pathname)), 'the ways to classic and to a new load').toEqual([V1_URL, REAL_URL]);
  });
});

// ===== S6 =====

test('S6. the old root\'s classic files are gone: /js/app.js and /css/styles.css are 404', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  const js = await request.get('/js/app.js'); // paths-ok: S6 probes the old root on purpose (roadmap §7)
  expect(js.status()).toBe(404);
  const css = await request.get('/css/styles.css'); // paths-ok: S6 probes the old root on purpose (roadmap §7)
  expect(css.status()).toBe(404);
});

// ===== S7 =====

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });

test('S7. classic at /v1/ and the new app at / side by side: an edit in one shows in the other without a reload', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie')]);
  await openReal(page);
  const classic = await openClassic(context, { base: V1_URL });
  await expect(classic.locator('.todo-item')).toHaveCount(3);
  await countQuestions(classic);

  // an edit in classic shows in the new app
  await renameIn(classic, 'Alpha', 'Alpha renamed');
  await expect.poll(() => cardTitles(page, 'active'), { message: 'the new app shows the classic edit' }).toEqual(['Alpha renamed', 'Bravo', 'Charlie']);

  // an edit in the new app shows in classic
  await cardOfApp(page, 'Bravo').first().getByRole('checkbox', { name: WORDS.markComplete('Bravo'), exact: true }).click();
  await expect.poll(async () => (await storedTasks(classic)).find((t) => t.id === 't_b').completed).toBe(true);
  await expect(cardOf(classic, 'Bravo').locator('.check'), 'classic shows the new app\'s edit').toBeChecked();
  expect(await questionsAsked(classic), 'classic asks nothing: the new app\'s writes carry the seal').toBe(0);
  // Changes on purpose in v1.4.1: a task checked off here stays in Active for the 0.6 s hold (item 7), so the section is read with a retrying poll
  await expect.poll(() => cardTitles(page, 'active'), { message: 'Bravo moves to Completed when the hold ends' }).toEqual(['Alpha renamed', 'Charlie']);
  expect((await storedList(page)).map((t) => t.title)).toEqual(['Alpha renamed', 'Bravo', 'Charlie']);
});

// ===== S8 =====

const HOUR = 3600e3;

/** What a classic 1.1 page shows of its start-up: the theme applied, the particle scene, the first render, the load finished. */
async function expectClassicBooted(classic, cards) {
  expect(await classic.evaluate(() => ({
    canvas: !!document.getElementById('three-canvas'),
    renderer: renderer !== null,
    scene: !!particles,
    rendered: document.getElementById('progressBar').style.width !== '',
    loaded: state.loaded === true,
    themed: document.documentElement.style.getPropertyValue('--primary') !== '' || getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() !== '',
  }))).toEqual({ canvas: true, renderer: true, scene: true, rendered: true, loaded: true, themed: true });
  await expect(classic.locator('.todo-item')).toHaveCount(cards);
}

for (const choice of ['1', null]) {
  test(`S8. rollback, choice ${choice === null ? 'absent' : "'1'"}: classic 1.1 boots over what the new app wrote, shows every item, saves a rename and keeps the v2 fields, and never navigates`, async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
    await seedApp(page, FIXTURE, { local: { [KEY]: choice } });

    // the new app writes the profile: the first load, a duplicate, a color, an attachment
    await openReal(page, withQuery(REAL_URL, 'v2'));
    await storeIdle(page);
    let menu = await openCardMenu(page, 'Shares the icon only');
    await menu.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
    await expect(cardOfApp(page, 'Shares the icon only (copy)')).toHaveCount(1);
    await page.evaluate(async () => {
      const { boot } = await import('/src/main.js');
      const b = await boot;
      const view = b.store.tasks().views.find((v) => v.title === 'Shares the icon only');
      const res = await b.store.updateItem(view.id, { color: '#ff8800' });
      if (res.status !== 'written') throw new Error(`updateItem answered ${res.status}`);
    });
    const dialog = await openEdit(page, 'Shares the icon only');
    await pickFiles(page, 'Add files…', { name: 'v2.txt', mimeType: 'text/plain', buffer: Buffer.from('written by the new app', 'utf8') });
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await storeIdle(page);
    const written = await storedList(page);
    expect(written.length).toBe(4);
    const target = written.find((t) => t.title === 'Shares the icon only');
    expect(target).toMatchObject({ color: '#ff8800' });
    expect(target.attachments.map((a) => a.name)).toEqual(['v2.txt']);
    const v2Fields = Object.fromEntries(written.map((t) => [t.id, Object.keys(t).sort()]));
    expect(await stored(page)).toBe(choice);

    // classic 1.1 (the cp1 copy) over it
    const navigations = [];
    const cp1 = await context.newPage();
    await noWebGLPage(cp1); // this test is about the data; S8b boots the copy with its WebGL scene
    cp1.on('framenavigated', (f) => { if (f === cp1.mainFrame()) navigations.push(f.url()); });
    await cp1.goto('/__dev/ref/cp1/');
    await waitForLoaded(cp1);
    await countQuestions(cp1);
    expect(await cp1.evaluate(() => ({ renderer: renderer === null, loaded: state.loaded === true, bar: document.getElementById('progressBar').style.width !== '' }))).toEqual({ renderer: true, loaded: true, bar: true });
    await expect(cp1.locator('.todo-item')).toHaveCount(4);
    expect(await cp1.locator('.todo-item .title').allTextContents()).toEqual(expect.arrayContaining(['Shares icon and attachment', 'Shares the icon only', 'Shares the icon only (copy)']));

    // a rename saves, and the stored item keeps every field the new app wrote
    await renameIn(cp1, 'Shares the icon only (copy)', 'Copy renamed in 1.1');
    const after = await storedTasks(cp1);
    expect(after.map((t) => t.title)).toContain('Copy renamed in 1.1');
    for (const t of after) {
      for (const field of v2Fields[t.id]) expect(Object.keys(t), `${t.title} keeps ${field}`).toContain(field);
    }
    expect(after.find((t) => t.title === 'Shares the icon only')).toMatchObject({ color: '#ff8800' });
    expect(after.find((t) => t.title === 'Copy renamed in 1.1').updatedAt, 'classic stamps the edit').toBeGreaterThan(written.find((t) => t.title === 'Shares the icon only (copy)').updatedAt);
    expect(await questionsAsked(cp1), 'classic asks nothing over the new app\'s seal').toBe(0);

    // the choice: shown as stored, never navigated, unchanged
    await cp1.locator('#settingsBtn').click();
    await expect(cp1.locator('#settingsModal')).toBeVisible();
    expect(await cp1.evaluate(() => ({ stay: document.getElementById('classicStay').checked, move: document.getElementById('classicMove').checked }))).toEqual(choice === '1' ? { stay: true, move: false } : { stay: false, move: true });
    await expect(cp1.locator('label', { hasText: choice === '1' ? 'Stay on 1.1' : 'Move me to the new version' })).toBeVisible();
    await cp1.waitForTimeout(500);
    expect(navigations, 'the cp1 copy never navigates').toEqual([expect.stringMatching(/\/__dev\/ref\/cp1\/$/)]);
    expect(await stored(cp1), 'the key is as it was').toBe(choice);
  });
}

test('S8b. classic 1.1 with its own WebGL scene boots fully over the new app\'s data (the canvas, the theme, the start-up code)', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  await seedApp(page, FIXTURE);
  await openReal(page);
  await storeIdle(page);
  const cp1 = await openCp1(context, { webgl: true });
  await expectClassicBooted(cp1, 3);
});

test('S8c. a file only a backup holds: the new app deletes its task, and classic 1.1 25 hours later keeps the record and drops the queue entry', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  const SOLO = 'f_solo0001';
  await seedApp(page, FIXTURE);
  await openReal(page);
  await storeIdle(page);
  expect((await realRecordIds(page)).some((id) => id.startsWith('b_pre2_')), 'the first load took pre2, which holds the file ids').toBe(true);

  // delete the task whose only file is SOLO (the shared ones are still held by the copy and the icon holders), and let the Undo expire
  const menu = await openCardMenu(page, 'Shares icon and attachment');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  const toast = page.locator('#toasts .toast, dialog .toast').first();
  await expect(toast).toContainText(WORDS.deleted('Shares icon and attachment'));
  await expect(page.locator('#toasts .toast, dialog .toast')).toHaveCount(0, { timeout: 20_000 });
  await storeIdle(page);
  const local = await readLocal(page, ['mp.pendingDeletes', 'mp.protectedFiles', 'hw.tasks']);
  const queue = JSON.parse(local['mp.pendingDeletes']);
  const entry = queue.find((e) => e.id === SOLO);
  expect(entry, 'the file is queued for deletion in 24 hours').toBeDefined();
  expect(entry.notBefore).toBeGreaterThan(Date.now() + 23 * HOUR);
  expect(JSON.parse(local['mp.protectedFiles']), 'a backup still holds the file').toContain(SOLO);
  expect(JSON.parse(local['hw.tasks']).some((t) => (t.attachments ?? []).some((a) => a.id === SOLO)), 'no task holds it any more').toBe(false);

  // classic 1.1, 25 hours later, runs the queue: the record stays (protected), the entry goes
  const cp1 = await context.newPage();
  await noWebGLPage(cp1);
  await cp1.clock.install({ time: Date.now() + 25 * HOUR });
  await cp1.goto('/__dev/ref/cp1/');
  await waitForLoaded(cp1);
  await expect.poll(async () => JSON.parse((await readLocal(cp1, ['mp.pendingDeletes']))['mp.pendingDeletes'] ?? '[]').some((e) => e.id === SOLO), { timeout: 20_000, message: 'classic ran the due queue' }).toBe(false);
  expect((await readFiles(cp1)).map((f) => f.id), 'the file record is still there').toContain(SOLO);
});

// ===== S11, S11b (v1.7.2): no service worker API, and the fallback's Reload link =====

test('S11. a browser without the service worker API: the app boots, and a browser that chose classic is sent to /v1/', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
  await page.addInitScript(() => { delete Navigator.prototype.serviceWorker; });
  await seedList(page, [item('t_a', 'Alpha')]);
  await openReal(page);
  expect(await page.evaluate(() => 'serviceWorker' in navigator), 'the API is gone').toBe(false);
  await expect(cardOfApp(page, 'Alpha')).toHaveCount(1);
  await page.evaluate((key) => localStorage.setItem(key, '1'), KEY);
  await page.goto(REAL_URL);
  await page.waitForURL((u) => u.pathname === V1_URL);
  await waitForLoaded(page);
});

test("S11b. a page that didn't start, in a browser that chose classic: the Reload link loads it again at ?v2, not at classic", async ({ page }) => {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, [KEY]: '1' } });
  await page.route('**/src/main.js', (route) => route.abort());
  await page.goto(`${withQuery(REAL_URL, 'v2')}#top`);
  await expect(page.locator('#boot-fallback')).toBeVisible();
  await page.unroute('**/src/main.js');
  await Promise.all([page.waitForEvent('load'), page.locator('#boot-fallback').getByRole('link', { name: 'Reload', exact: true }).click()]);
  expect(await waitBooted(page)).toBe('ready');
  expect(here(page).pathname + here(page).search).toBe(withQuery(REAL_URL, 'v2'));
  expect(await stored(page)).toBe('1');
});
