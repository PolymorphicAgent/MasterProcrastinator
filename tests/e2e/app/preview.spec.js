// The new app in preview mode (v1.3.1, roadmap section 4.10): /next.html works on a copy of the real profile and writes only its own database
// `mpPreview`. Every test runs under the isolation fixture (tests/helpers/isolation.js): real storage is snapshotted before and after, and a call
// spy reports any real write or lock that a preview page even tries. In every test `page` is the seed and snapshot page and stays at SEED_URL;
// each preview page and each classic page is another page of the context (`context.newPage()`).
//
// Playwright's WebKit cannot store a Blob in IndexedDB, so the copy's first-load `pre2` fails there and the store opens read-only
// (`first-load`): tests 1, 1b and 9 run reduced with an `untestable` annotation; tests 2, 3 and 5 are skipped there with that reason.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   1   build the store with `adapters.local` (a page error at the first-load write); copy `mp.*` keys too (the `kv` assertion)
//   1b/1c   in adapters.js, `const mayCreate = create === true` (masterProcrastinator appears and the fixture fails)
//   2   a writer that never flushes (the `kv` assertion); a boot that always recopies (the date changes and the item is gone)
//   3   `replacePreview` without the `files` clear (the b_pre2 id is the recorded one); Reset without the reload (the page keeps the old copy)
//   4   request `mp.preview` without `ifAvailable` (B waits: the status assertion times out); a `pagehide` that doesn't release the lock
//   5a  a db.js that puts into the real database in preview mode (the fixture fails); 5b a `get` without the real fallback
//   6   `cspKindFor` back to classic for next.html (the assignment succeeds in Chromium)
//   7   hide the fallback in the markup (both fail)
//   8   treat a `local` lock kind as supported (8a boots ready); leave the fallback visible in the unsupported state (8a); release `mp.preview` on `failed` (8b's second page boots ready)
//   9   default to real when the meta is missing; compare the content case-insensitively or trimmed (the REAL and `real ` variants boot real)
//   10  (fix loop 1, FX1-1) a boot or a Reset that goes on after the persisted pagehide (no `S.left` check after the awaits of startPreview, start and
//       reset: 10a boots ready with a live writer, 10b replaces the copy)
//   10d/10e  (FX1-12) a pagehide (or leave()) that doesn't close the store's own file-store connection (`closeConnections`): a b_pre2_ record
//       lands after the pagehide at the backups hook's listing (10d), a b_daily_ record after the tick's first transaction (10e)
//   11  (FX1-2) a Reset that ignores `flush()`'s failure (it stops the writer, and the text says "unchanged")
//   13  (FX1-11) an `onWriterState` that never shows the save-failed text, or never clears it
//   14  (FX1-11) a Reset with no 'Resetting…' or with its buttons on; no Reload button on a failed Reset; a failed Reset's text
//   14b (FX1-11) a Reset that never calls `banner.setBusy(true)` (the buttons stay on while it runs) or never `setBusy(false)` when it fails
//   15  (FX1-11) a render without the ' Read-only (<reason>).' suffix
//   12  (FX1-3) an `onWriterState` that doesn't stand down on a failed page (the text is blanked when the in-flight write lands)

import { guard } from '../../helpers/guard.js';
import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL, CLASSIC_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { addTask } from '../classic/tasks-support.js';
import { noWebGL, waitForLoaded } from '../classic/store-support.js';
import {
  NEWAPP_CSP, addItem, bootOf, canStoreBlob, databaseNames, flushPreview, openApp, previewState, readPreview, realRecordIds, seedApp,
  seedLocalOnly, sealOf, stampOf, titlesOf, untestable, waitBooted, waitPreviewLockFree,
} from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

const items = (n) => `Loaded ${n} ${n === 1 ? 'item' : 'items'}.`;
const READ_ONLY_FIRST_LOAD = ' Read-only (first-load).';
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the copy's pre2 fails and the store is read-only (first-load)";
const COPIED = ['hw.tasks', 'hw.tasksSeal', 'noFirstVisit', 'lastLoadedVersion'];
const QUIET = { dirty: 0, writing: false, failed: null };
const SECOND_TAB = 'The preview is already open in another tab. Use that tab, or close it and reload this one.';
const openPreview = (context, options) => openApp(context, (p) => p.goto(PREVIEW_URL), options);
const objectItems = (list) => list.filter((x) => x !== null && typeof x === 'object' && !Array.isArray(x));

/** Wait until the page's store has nothing in flight and the writer has nothing dirty or writing. */
async function quiet(page) {
  await expect.poll(() => page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    await b.store.idle();
    await b.preview.flush();
    return b.preview.state();
  })).toEqual(QUIET);
}

// ------------------------------------------------------------------------------------------------------------------------------------
// Nothing is allowed, but for the two things that tests 6 and 7a do on purpose (a guard registered inside a describe block would not remove
// the file-level one, so the allowances are chosen by test).
guard({
  allow: (testInfo) => {
    if (testInfo.title.startsWith('6. ')) {
      return [{ match: /require-trusted-types-for|TrustedHTML|injection sink/, kind: ['console.error', 'csp violation'], reason: 'test 6 plants a Trusted Types sink on purpose' }];
    }
    if (testInfo.title.startsWith('12. ')) {
      return [{ match: /planted failure after the load/, reason: 'test 12 plants an unexpected error after the load, which the boot rethrows from a timer' }];
    }
    if (testInfo.title.startsWith('7a. ')) {
      return [{ match: /^Failed to load resource: net::ERR_FAILED$/, kind: 'console.error', reason: 'test 7a blocks the module on purpose' }];
    }
    return [];
  },
});

test.describe('first open', () => {
  test('1. the copy is made, the page boots ready, the banner says so @smoke', async ({ page, context, isolation }, testInfo) => {
    const { blobs, list } = await seedApp(page, 'v1-classic-shared-files', { local: { 'mp.classic': '1', 'mp.settings': '{}' } });
    const seeded = await readLocal(page);
    await isolation.begin(page);

    const p = await context.newPage();
    const response = await p.goto(PREVIEW_URL);
    expect(response.headers()['content-security-policy']).toBe(NEWAPP_CSP);
    expect(await waitBooted(p)).toBe('ready');
    const stamp = stampOf();
    expect(await bootOf(p)).toEqual({ status: 'ready', mode: 'preview', cause: null, version: stamp.version, build: stamp.build });

    await expect(p.locator('#preview-banner')).toBeVisible();
    await expect(p.locator('.preview-banner-text')).toHaveText("Preview: changes here don't affect your real tasks");
    await expect(p.locator('#preview-reset')).toBeVisible();
    await expect(p.locator('#preview-reset')).toHaveText('Reset from real data');
    await expect(p.locator('#preview-real-link')).toBeVisible();
    expect(await p.locator('#preview-real-link').evaluate((a) => new URL(a.href).pathname)).toBe('/');
    await expect(p.locator('#boot-fallback')).toBeHidden();

    const count = objectItems(list).length;
    if (blobs) await expect(p.locator('#app-status')).toHaveText(items(count));
    else {
      await expect(p.locator('#app-status')).toHaveText(`${items(count)}${READ_ONLY_FIRST_LOAD}`);
      untestable(testInfo, NO_BLOB);
    }

    await flushPreview(p);
    const stored = await readPreview(p);
    for (const key of COPIED) expect(stored.kv[key], key).toBe(seeded[key]);
    expect(stored.kv['mp.classic']).toBeUndefined();
    expect(stored.kv['mp.settings']).toBeUndefined();
    expect(stored.kv['preview.copiedAt']).toMatch(/^[1-9][0-9]+$/);
    if (blobs) {
      expect(stored.kv['hw.schema']).toBe('2');
      expect(stored.files.filter((f) => f.id.startsWith('b_pre2_'))).toHaveLength(1);
      expect((await realRecordIds(page)).filter((id) => id.startsWith('b_'))).toEqual([]);
    }
  });

  test('1b. first open on a profile without masterProcrastinator @smoke', async ({ page, context, isolation }, testInfo) => {
    const { list } = await seedLocalOnly(page, 'v1-classic-long-urls');
    await isolation.begin(page);
    const p = await openPreview(context);
    const b = await bootOf(p);
    expect([b.status, b.mode]).toEqual(['ready', 'preview']);
    const blobs = await canStoreBlob(page);
    await expect(p.locator('#app-status')).toHaveText(blobs ? items(objectItems(list).length) : `${items(objectItems(list).length)}${READ_ONLY_FIRST_LOAD}`);
    if (!blobs) untestable(testInfo, NO_BLOB);
    const names = await databaseNames(page);
    expect(names).toContain('mpPreview');
    expect(names).not.toContain('masterProcrastinator');
  });

  test('1c. a fresh profile @smoke', async ({ page, context, isolation }) => {
    await isolation.begin(page);
    const p = await openPreview(context);
    expect((await bootOf(p)).status).toBe('ready');
    await expect(p.locator('#app-status')).toHaveText(items(0));
    await flushPreview(p);
    const stored = await readPreview(p);
    // The load's own shadow backup may exist (an empty profile still takes one); pre2, prerelease and daily are not taken (D31).
    expect(stored.files.filter((f) => /^b_(pre2|prerelease|daily)_/.test(f.id))).toEqual([]);
    expect(await databaseNames(page)).not.toContain('masterProcrastinator');
  });
});

test('2. the write-back and a reload', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await openPreview(context);
  const base = objectItems(list).length;
  await expect(p.locator('#app-status')).toHaveText(items(base));
  const before = (await readPreview(p)).kv['preview.copiedAt'];

  expect(await addItem(p, 'preview only')).toBe('written');
  expect(['written', 'idle']).toContain(await flushPreview(p)); // 'idle' only if the writer's own timer got there first
  const stored = await readPreview(p);
  expect(JSON.parse(stored.kv['hw.tasks']).map((t) => t.title)).toContain('preview only');
  expect(stored.kv['hw.tasksSeal']).toBe(sealOf(stored.kv['hw.tasks']));

  await p.reload();
  expect(await waitBooted(p)).toBe('ready');
  await expect(p.locator('#app-status')).toHaveText(items(base + 1));
  expect((await readPreview(p)).kv['preview.copiedAt']).toBe(before); // read back, not made again

  const c = await context.newPage();
  await noWebGL(c);
  await c.goto(CLASSIC_URL);
  await waitForLoaded(c);
  await expect(c.locator('#todoList .todo-item')).toHaveCount(base);
  await expect(c.locator('.todo-item .title', { hasText: 'preview only' })).toHaveCount(0);
});

test('3. Reset from real data replaces the copy and the preview\'s own backups', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);

  // phase 1: a change in the preview
  const p1 = await openPreview(context);
  expect(await addItem(p1, 'preview item')).toBe('written');
  expect(['written', 'idle']).toContain(await flushPreview(p1));
  expect(JSON.parse((await readPreview(p1)).kv['hw.tasks']).map((t) => t.title)).toContain('preview item');
  await p1.close();
  await waitPreviewLockFree(page);

  // a change in real storage, on purpose, with no preview page alive
  await isolation.pause(page);
  const c = await context.newPage();
  await noWebGL(c);
  await c.goto(CLASSIC_URL);
  await waitForLoaded(c);
  await addTask(c, { title: 'classic task' });
  await expect(c.locator('.todo-item .title', { hasText: 'classic task' })).toHaveCount(1);
  await c.close();
  await isolation.begin(page); // the new baseline holds the classic task

  // phase 2: the preview still has its own copy; Reset brings the classic task in
  const p2 = await openPreview(context);
  const old = await titlesOf(p2);
  expect(old).toContain('preview item');
  expect(old).not.toContain('classic task');
  await flushPreview(p2);
  const recorded = await readPreview(p2);
  const oldPre2 = recorded.files.filter((f) => f.id.startsWith('b_pre2_')).map((f) => f.id);
  expect(oldPre2).toHaveLength(1);

  // the keyboard path: Tab to Reset, Enter, focus on Cancel, Esc returns to Reset
  for (let i = 0; i < 6; i++) {
    if (await p2.evaluate(() => document.activeElement?.id === 'preview-reset')) break;
    await p2.keyboard.press('Tab');
  }
  await expect(p2.locator('#preview-reset')).toBeFocused();
  await p2.keyboard.press('Enter');
  await expect(p2.locator('#preview-confirm')).toBeVisible();
  await expect(p2.locator('#preview-reset')).toBeHidden();
  await expect(p2.locator('#preview-confirm-no')).toBeFocused();
  await p2.keyboard.press('Escape');
  await expect(p2.locator('#preview-confirm')).toBeHidden();
  await expect(p2.locator('#preview-reset')).toBeFocused();
  // and Cancel by the mouse
  await p2.locator('#preview-reset').click();
  await p2.locator('#preview-confirm-no').click();
  await expect(p2.locator('#preview-confirm')).toBeHidden();
  expect((await readPreview(p2)).kv['preview.copiedAt']).toBe(recorded.kv['preview.copiedAt']); // asking changed nothing

  // the mouse path: Reset, then the confirm
  const clickedAt = await p2.evaluate(() => Date.now());
  await p2.locator('#preview-reset').click();
  await expect(p2.locator('#preview-confirm-text')).toBeVisible();
  await Promise.all([p2.waitForEvent('load'), p2.locator('#preview-confirm-yes').click()]);
  expect(await waitBooted(p2)).toBe('ready');

  const after = await titlesOf(p2);
  expect(after).toContain('classic task');
  expect(after).not.toContain('preview item');
  await flushPreview(p2);
  const reset = await readPreview(p2);
  expect(Number(reset.kv['preview.copiedAt'])).toBeGreaterThan(Number(recorded.kv['preview.copiedAt']));
  const newPre2 = reset.files.filter((f) => f.id.startsWith('b_pre2_'));
  expect(newPre2).toHaveLength(1);
  expect(oldPre2).not.toContain(newPre2[0].id);
  expect(newPre2[0].createdAt).toBeGreaterThanOrEqual(clickedAt);
});

test('4. one preview tab at a time @smoke', async ({ page, context, isolation }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);

  const A = await openPreview(context);
  expect((await bootOf(A)).status).toBe('ready');
  await quiet(A); // A's first-load writes reach kv up to 2 s after the boot
  const before = (await readPreview(page)).kv;

  const B = await openPreview(context, {
    init: () => {
      window.__opens = 0;
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function opened(...args) {
        window.__opens += 1;
        return open.apply(this, args);
      };
    },
  });
  expect((await bootOf(B)).status).toBe('second-tab');
  await expect(B.locator('#preview-status')).toHaveText(SECOND_TAB);
  await expect(B.locator('#preview-reset')).toBeHidden();
  await expect(B.locator('#boot-fallback')).toBeHidden();
  expect(await B.evaluate(() => window.__opens)).toBe(0); // B opened no database at all
  expect(await previewState(A)).toEqual(QUIET);
  expect((await readPreview(page)).kv).toEqual(before); // so any change would be B's

  // A goes to the back/forward cache: it lets go of the lock, and B (reloaded) takes it
  await A.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await waitPreviewLockFree(page);
  await B.reload();
  expect(await waitBooted(B)).toBe('ready');
  // A comes back: it reloads and finds B holding the lock
  await Promise.all([A.waitForEvent('load'), A.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))]);
  expect(await waitBooted(A)).toBe('second-tab');
});

test.describe('real files, preview writes', () => {
  test('5a. the inline move writes mpPreview, never the real database', async ({ page, context, isolation, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    await seedApp(page, 'v1-classic-legacy-inline');
    await isolation.begin(page);
    const p = await openPreview(context);
    await expect.poll(() => p.evaluate(async () => {
      const { boot } = await import('/src/main.js');
      const b = await boot;
      const s = b.store.state();
      return s.inline.count === 0 && !s.inline.moving;
    })).toBe(true);
    await quiet(p);
    const stored = await readPreview(p);
    const moved = stored.files.filter((f) => f.id.startsWith('f_')).map((f) => f.id);
    expect(moved.length).toBeGreaterThan(0);
    const referenced = [];
    for (const item of JSON.parse(stored.kv['hw.tasks'])) {
      if (typeof item.iconId === 'string' && item.iconId.startsWith('f_')) referenced.push(item.iconId);
      for (const a of item.attachments ?? []) if (typeof a.id === 'string') referenced.push(a.id);
    }
    expect(referenced.length).toBeGreaterThan(0);
    for (const id of referenced) expect(moved).toContain(id);
  });

  test('5b. a preview reads a real file through the fallback and holds no copy of it', async ({ page, context, isolation, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    const { files } = await seedApp(page, 'v1-classic-shared-files');
    await isolation.begin(page);
    const p = await openPreview(context);
    const wanted = files.find((f) => f.id === 'f_sharedico');
    const record = await p.evaluate(async () => {
      const { boot } = await import('/src/main.js');
      const b = await boot;
      const rec = await b.store.fileStore().get('f_sharedico');
      return rec === undefined ? null : { name: rec.name, type: rec.type };
    });
    expect(record).toEqual({ name: wanted.name, type: wanted.type });
    expect((await readPreview(p)).files.filter((f) => f.id.startsWith('f_'))).toEqual([]);
  });
});

test.describe('Trusted Types are enforced', () => {
  // The assignment below is a Trusted Types sink on purpose: the policy blocks it, and the guard's allowance for test 6 takes that violation.
  test('6. innerHTML cannot be assigned on a booted preview page @smoke', async ({ page, context, isolation }, testInfo) => {
    await isolation.begin(page);
    const p = await openPreview(context);
    const outcome = await p.evaluate(() => {
      try {
        document.body.innerHTML = '<b>x</b>';
        return 'assigned';
      } catch (e) {
        return e.name;
      }
    });
    if (outcome === 'assigned') {
      const header = (await p.request.get(PREVIEW_URL)).headers()['content-security-policy'];
      expect(header).toContain("require-trusted-types-for 'script'");
      untestable(testInfo, 'this engine does not enforce Trusted Types: only the header is checked');
    } else {
      expect(outcome).toBe('TypeError');
    }
  });
});

test.describe('the fallback', () => {
  test.describe('module blocked', () => {
    test('7a. the page stays booting and shows its fallback @smoke', async ({ page, context, isolation }) => {
      await isolation.begin(page);
      const p = await context.newPage();
      await p.route('**/src/main.js', (route) => route.abort());
      await p.goto(PREVIEW_URL);
      await expect(p.locator('#boot-fallback')).toBeVisible();
      expect(await p.evaluate(() => document.documentElement.dataset.mpBoot)).toBe('booting');
      expect(await p.locator('#boot-fallback a').evaluate((a) => new URL(a.href).pathname)).toBe('/');
      await expect(p.locator('.preview-banner-text')).toBeVisible();
    });
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('7b. the noscript text, the fallback link and the banner message are visible @smoke', async ({ context }) => {
      // No script runs, so the isolation fixture judges nothing here (it uses the test's own context).
      const p = await context.newPage();
      await p.goto(PREVIEW_URL);
      // (Playwright's text matching skips <noscript> content, so the paragraph inside it is addressed by its element.)
      await expect(p.locator('noscript p')).toBeVisible();
      await expect(p.locator('noscript p')).toHaveText('The new version needs JavaScript.');
      await expect(p.locator('#boot-fallback a')).toBeVisible();
      await expect(p.locator('.preview-banner-text')).toBeVisible();
    });
  });
});

test.describe('unsupported and failed', () => {
  test('8a. no Web Locks: the preview says so and opens nothing', async ({ page, context, isolation }) => {
    await isolation.begin(page);
    const p = await openPreview(context, { init: () => Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined }) });
    const b = await bootOf(p);
    expect(b.status).toBe('unsupported');
    await expect(p.locator('#preview-status')).toHaveText("This browser can't run the preview.");
    await expect(p.locator('#preview-reset')).toBeHidden();
    await expect(p.locator('#boot-fallback')).toBeHidden(); // the status text says it all: the fallback link is not left beside it
    expect(await p.evaluate(() => document.documentElement.dataset.mpBoot)).toBe('unsupported');
    expect(await databaseNames(page)).not.toContain('mpPreview');
  });

  test('8b. a failed open keeps the lock: the failed page says so and a second page finds it taken', async ({ page, context, isolation }) => {
    await isolation.begin(page);
    const p = await openPreview(context, {
      init: () => {
        IDBFactory.prototype.open = function refused() {
          throw new DOMException('test', 'SecurityError');
        };
      },
    });
    const b = await bootOf(p);
    expect([b.status, b.cause]).toEqual(['failed', 'open']);
    await expect(p.locator('#preview-status')).toHaveText("The preview couldn't start.");
    await expect(p.locator('#boot-fallback')).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.dataset.mpBoot)).toBe('failed');

    const q = await openPreview(context);
    expect((await bootOf(q)).status).toBe('second-tab');
  });
});

test.describe('a persisted pagehide releases mp.preview for good (fix loop 1, FX1-1)', () => {
  // The page leaves at one step of the boot: `at` is 'open' (the first IndexedDB open, right after the lock's grant), 'read' (the first
  // transaction on mpPreview, the read of the copy) or 'copy' (the first readwrite transaction on mpPreview, the first open's copy).
  // Runs in the page, as a string (support.js's `init` is passed to addInitScript as it is): it counts the readwrite transactions made after.
  function leaveAt(at) {
    const open = IDBFactory.prototype.open;
    const transaction = IDBDatabase.prototype.transaction;
    let left = false;
    window.__after = 0; // readwrite transactions on mpPreview made after the page left
    const leave = () => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      left = true;
    };
    IDBFactory.prototype.open = function opened(...args) {
      if (at === 'open' && !left) leave();
      return open.apply(this, args);
    };
    IDBDatabase.prototype.transaction = function counted(stores, mode, ...rest) {
      const tx = transaction.call(this, stores, mode, ...rest);
      if (this.name === 'mpPreview') {
        if (left && mode === 'readwrite') window.__after += 1;
        else if (!left && ((at === 'read' && mode === 'readonly') || (at === 'copy' && mode === 'readwrite'))) leave();
      }
      return tx;
    };
  }

  for (const at of ['open', 'read', 'copy']) {
    test(`10a. during the boot, at ${at}: never ready, no writer, no write; another tab takes the lock and its copy is unchanged`, async ({ page, context, isolation, browserName }) => {
      test.skip(browserName === 'webkit', NO_BLOB);
      await seedApp(page, 'v1-classic-shared-files');
      await isolation.begin(page);

      const A = await openPreview(context, { init: `(${leaveAt.toString()})(${JSON.stringify(at)})` });
      const a = await A.evaluate(async () => {
        const { boot } = await import('/src/main.js');
        const b = await boot;
        return { status: b.status, cause: b.cause, store: b.store, preview: b.preview, held: (await navigator.locks.query()).held.map((l) => l.name), after: window.__after };
      });
      expect(a).toEqual({ status: 'failed', cause: 'hidden', store: null, preview: null, held: [], after: 0 });
      await expect(A.locator('#app-status')).not.toHaveText(/^Loaded /);

      // B is the lock holder now; whatever A did, B's copy is the one it finds and A adds nothing to it.
      const B = await openPreview(context);
      expect((await bootOf(B)).status).toBe('ready');
      await quiet(B);
      const before = await readPreview(page);
      await quiet(B);
      expect(await readPreview(page)).toEqual(before);
      expect(await titlesOf(B)).toEqual(JSON.parse(before.kv['hw.tasks']).filter((t) => t !== null && typeof t === 'object').map((t) => t.title));
    });
  }

  test('10c. during the load: never ready, no render, no timer', async ({ page, context, isolation, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    await seedApp(page, 'v1-classic-shared-files');
    await isolation.begin(page);

    // At the second readwrite transaction on mpPreview (the copy's was the first: the store's first-load backup is the second) the page
    // leaves; the load goes on in the closed store and ends after the handler ran.
    const A = await openPreview(context, {
      init: () => {
        const transaction = IDBDatabase.prototype.transaction;
        let writes = 0;
        IDBDatabase.prototype.transaction = function counted(stores, mode, ...rest) {
          const tx = transaction.call(this, stores, mode, ...rest);
          if (window.__left && this.name === 'mpPreview' && mode === 'readwrite') window.__after += 1;
          if (this.name === 'mpPreview' && mode === 'readwrite' && ++writes === 2) {
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
            window.__left = true;
          }
          return tx;
        };
        window.__after = 0; // readwrite transactions on mpPreview made after the page left
      },
    });
    const a = await A.evaluate(async () => {
      const { boot } = await import('/src/main.js');
      const b = await boot;
      return { status: b.status, cause: b.cause, store: b.store, preview: b.preview, held: (await navigator.locks.query()).held.map((l) => l.name), after: window.__after };
    });
    expect(a).toEqual({ status: 'failed', cause: 'hidden', store: null, preview: null, held: [], after: 0 });
    await expect(A.locator('#app-status')).not.toHaveText(/^Loaded /);
  });

  // FX1-12: the store opens its own connection to mpPreview, which `store.close()` closes only once the store is idle. A persisted pagehide
  // during the first-load steps (the backups hook's listing, in the lock) or during the 20-minute tick (`dailyTick`'s listing) must close it
  // at once, or the put that follows lands over a database that another tab holds by then.
  for (const nth of [1, 2]) {
    test(`10d. during the load, at the ${nth === 1 ? 'first' : 'second'} listing of the backups hook: no readwrite transaction after the pagehide, no backup record added`, async ({ page, context, isolation, browserName }) => {
      test.skip(browserName === 'webkit', NO_BLOB);
      await seedApp(page, 'v1-classic-shared-files');
      await isolation.begin(page);

      // The copy's write is the first readwrite on mpPreview; the nth readonly transaction after it is the backups hook's listing.
      function leaveAtListing(which) {
        const transaction = IDBDatabase.prototype.transaction;
        let writes = 0;
        let reads = 0;
        window.__left = false;
        window.__after = 0; // readwrite transactions on mpPreview made after the page left
        IDBDatabase.prototype.transaction = function counted(stores, mode, ...rest) {
          const tx = transaction.call(this, stores, mode, ...rest);
          if (this.name !== 'mpPreview') return tx;
          if (window.__left && mode === 'readwrite') window.__after += 1;
          if (mode === 'readwrite') writes += 1;
          else if (writes >= 1 && !window.__left && ++reads === which) {
            window.__left = true;
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
          }
          return tx;
        };
      }
      const A = await openPreview(context, { init: `(${leaveAtListing.toString()})(${nth})` });
      const a = await A.evaluate(async () => {
        const { boot } = await import('/src/main.js');
        const b = await boot;
        await new Promise((resolve) => setTimeout(resolve, 500)); // what a late put would need to land
        return { status: b.status, cause: b.cause, left: window.__left, held: (await navigator.locks.query()).held.map((l) => l.name), after: window.__after };
      });
      expect(a).toEqual({ status: 'failed', cause: 'hidden', left: true, held: [], after: 0 });
      expect((await readPreview(page)).files.filter((f) => f.id.startsWith('b_'))).toEqual([]);
    });
  }

  test('10e. after ready, a pagehide at the 20-minute tick\'s first mpPreview transaction writes no b_daily_ record', async ({ page, context, isolation, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    await seedApp(page, 'v1-classic-shared-files');
    await isolation.begin(page);
    // The page's clock starts at 23:50 local time, so the tick at 00:10 is on another local day and a `daily` is due.
    const start = new Date();
    start.setHours(23, 50, 0, 0);
    const A = await openApp(context, async (p) => {
      await p.clock.install({ time: start });
      await p.goto(PREVIEW_URL);
    }, {
      init: () => {
        const transaction = IDBDatabase.prototype.transaction;
        window.__armed = false;
        window.__left = false;
        window.__after = 0; // readwrite transactions on mpPreview made after the page left
        IDBDatabase.prototype.transaction = function counted(stores, mode, ...rest) {
          const tx = transaction.call(this, stores, mode, ...rest);
          if (this.name !== 'mpPreview') return tx;
          if (window.__left && mode === 'readwrite') window.__after += 1;
          if (window.__armed && !window.__left && mode !== 'readwrite') {
            window.__left = true;
            window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
          }
          return tx;
        };
      },
    });
    expect((await bootOf(A)).status).toBe('ready');
    await quiet(A);
    const before = (await readPreview(page)).files.map((f) => f.id);
    expect(before.some((id) => id.startsWith('b_pre2_'))).toBe(true);
    expect(before.some((id) => id.startsWith('b_daily_'))).toBe(false);
    await A.evaluate(() => { window.__armed = true; });
    await A.clock.runFor(20 * 60 * 1000 + 1000);
    await expect.poll(() => A.evaluate(() => window.__left)).toBe(true); // the tick reached mpPreview
    await A.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500))); // what a late put would need to land (the page clock still runs)
    await A.clock.runFor(1000);
    expect(await A.evaluate(() => window.__after)).toBe(0);
    expect((await readPreview(page)).files.map((f) => f.id)).toEqual(before);
  });

  test('10b. during a Reset: it never replaces the copy, and another tab takes the lock', async ({ page, context, isolation, browserName }) => {
    test.skip(browserName === 'webkit', NO_BLOB);
    await seedApp(page, 'v1-classic-shared-files');
    await isolation.begin(page);
    const A = await openPreview(context);
    expect((await bootOf(A)).status).toBe('ready');
    await quiet(A);
    const before = await readPreview(page);

    // Reset runs up to its first await (the store's close); the page then goes to the back/forward cache, and Reset carries on after it.
    const r = await A.evaluate(async () => {
      const { boot } = await import('/src/main.js');
      const b = await boot;
      const pending = b.preview.reset();
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      const result = await pending;
      return { result, held: (await navigator.locks.query()).held.map((l) => l.name) };
    });
    expect(r).toEqual({ result: { status: 'failed', cause: 'hidden' }, held: [] });
    expect(await readPreview(page)).toEqual(before); // no replacePreview: the copy, its date and its backups are as they were

    const B = await openPreview(context);
    expect((await bootOf(B)).status).toBe('ready');
    await quiet(B);
    expect((await readPreview(page)).kv['preview.copiedAt']).toBe(before.kv['preview.copiedAt']);
    // A Reset asked of the page that left does nothing at all
    expect(await A.evaluate(async () => {
      const { boot } = await import('/src/main.js');
      return (await boot).preview.reset();
    })).toEqual({ status: 'failed', cause: 'hidden' });
    await quiet(B);
    expect((await readPreview(page)).kv['preview.copiedAt']).toBe(before.kv['preview.copiedAt']);
  });
});

test('11. a Reset whose last flush fails does not run, says so, and keeps the writer retrying (FX1-2)', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await openPreview(context);
  expect((await bootOf(p)).status).toBe('ready');
  await quiet(p);
  const before = await readPreview(page);

  const r = await p.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    // From now on every readwrite transaction of mpPreview fails (a full disk, say).
    const tx = IDBDatabase.prototype.transaction;
    window.__tx = tx;
    IDBDatabase.prototype.transaction = function refused(stores, mode, ...rest) {
      if (this.name === 'mpPreview' && mode === 'readwrite') throw new DOMException('full', 'QuotaExceededError');
      return tx.call(this, stores, mode, ...rest);
    };
    const add = await b.store.addItem({ title: 'unsaved edit' });
    const result = await b.preview.reset();
    return { add: add.status, result, status: document.getElementById('preview-status').textContent, writer: b.preview.state() };
  });
  expect(r.add).toBe('written');
  expect(r.result).toEqual({ status: 'failed', cause: 'unsaved' });
  expect(r.status).toMatch(/^Reset didn't run, and the preview's latest changes couldn't be saved\./);
  expect(r.status).not.toMatch(/unchanged/);
  expect(r.writer.failed).toBe('full');
  expect(r.writer.dirty).toBeGreaterThan(0);
  await expect(p.locator('#preview-reload')).toBeVisible();
  expect((await readPreview(page)).kv['preview.copiedAt']).toBe(before.kv['preview.copiedAt']);

  // The disk recovers: the writer was never stopped, so its next flush writes the edit, and the line follows.
  await p.evaluate(() => { IDBDatabase.prototype.transaction = window.__tx; });
  expect(await flushPreview(p)).toBe('written');
  await expect(p.locator('#preview-status')).toHaveText("Reset didn't run. The preview's latest changes are saved now. Reload to go on.");
  expect(JSON.parse((await readPreview(page)).kv['hw.tasks']).map((t) => t.title)).toContain('unsaved edit');
});

test('12. a failed page keeps its "couldn\'t start" text when a write lands later (FX1-3)', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await context.newPage();
  await p.route('**/src/main.js', async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    for (const h of ['content-encoding', 'content-length', 'etag']) delete headers[h];
    const body = await response.text();
    const at = 'await store.load({ backups: fl.backups, migrate: fl.migrate });';
    expect(body, 'main.js has the load line').toContain(at);
    await route.fulfill({ status: response.status(), headers, body: body.replace(at, `${at} throw new TypeError('planted failure after the load');`) });
  });
  await p.goto(PREVIEW_URL);
  expect(await waitBooted(p)).toBe('failed');
  expect((await bootOf(p)).cause).toBe('unexpected');
  await expect(p.locator('#preview-status')).toHaveText("The preview couldn't start.");
  await expect(p.locator('#boot-fallback')).toBeVisible();
  // The first-load writes were dirty when the page failed: its last flush is in flight. A read made now runs after that write, and the
  // writer's state change comes in the tasks that follow.
  await readPreview(page);
  await p.evaluate(() => new Promise((resolve) => setTimeout(() => setTimeout(resolve, 0), 0)));
  await expect(p.locator('#preview-status')).toHaveText("The preview couldn't start.");
});

/** From now on every readwrite transaction of mpPreview fails in `page` (a full disk, say); `window.__tx` is the original. */
function failWrites(page) {
  return page.evaluate(() => {
    const tx = IDBDatabase.prototype.transaction;
    window.__tx = tx;
    IDBDatabase.prototype.transaction = function refused(stores, mode, ...rest) {
      if (this.name === 'mpPreview' && mode === 'readwrite') throw new DOMException('full', 'QuotaExceededError');
      return tx.call(this, stores, mode, ...rest);
    };
  });
}
const allowWrites = (page) => page.evaluate(() => { IDBDatabase.prototype.transaction = window.__tx; });

test('13. a write-back that fails says so on the banner, and the text clears when a later write lands (item 14) @smoke', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await openPreview(context);
  expect((await bootOf(p)).status).toBe('ready');
  await quiet(p);
  await expect(p.locator('#preview-status')).toHaveText('');

  await failWrites(p);
  expect(await addItem(p, 'edit while the disk is full')).toBe('written');
  expect(await flushPreview(p)).toBe('failed');
  await expect(p.locator('#preview-status')).toHaveText("Couldn't save the preview's changes. They will be lost when this tab closes.");
  expect((await previewState(p)).failed).toBe('full');

  await allowWrites(p);
  expect(await flushPreview(p)).toBe('written');
  await expect(p.locator('#preview-status')).toHaveText('');
  expect(JSON.parse((await readPreview(page)).kv['hw.tasks']).map((t) => t.title)).toContain('edit while the disk is full');
});

test('14. a Reset that fails shows "Resetting…" with its buttons off, then "Reset failed", the Reload button, and the copy unchanged (item 15) @smoke', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await openPreview(context);
  expect((await bootOf(p)).status).toBe('ready');
  await quiet(p);
  const before = await readPreview(page);
  const count = await p.locator('#app').getAttribute('data-count');
  await expect(p.locator('#preview-reload')).toBeHidden();

  // Record every text the status line takes, and the state of the confirm button when it takes it.
  await p.evaluate(() => {
    window.__seen = [];
    const status = document.getElementById('preview-status');
    new MutationObserver(() => window.__seen.push({ text: status.textContent, yesDisabled: document.getElementById('preview-confirm-yes').disabled }))
      .observe(status, { childList: true, characterData: true, subtree: true });
  });
  await failWrites(p); // nothing is dirty, so the flush writes nothing; the replace of the copy is what fails
  await p.locator('#preview-reset').click();
  await p.locator('#preview-confirm-yes').click();

  await expect(p.locator('#preview-status')).toHaveText('Reset failed. Your preview is unchanged.');
  const seen = await p.evaluate(() => window.__seen);
  expect(seen[0]).toEqual({ text: 'Resetting…', yesDisabled: true });
  expect(seen.at(-1).text).toBe('Reset failed. Your preview is unchanged.');
  await expect(p.locator('#preview-reload')).toBeVisible();
  await expect(p.locator('#preview-reload')).toBeEnabled();
  await expect(p.locator('#preview-reset')).toBeHidden();
  await expect(p.locator('#preview-confirm')).toBeHidden();
  expect(await readPreview(page)).toEqual(before); // the copy, its date and its backups are as they were

  // Reload gives the page back on the unchanged copy.
  await allowWrites(p);
  await p.locator('#preview-reload').click();
  expect(await waitBooted(p)).toBe('ready');
  await expect(p.locator('#app-status')).toHaveText(items(Number(count)));
  await expect(p.locator('#preview-reload')).toBeHidden();
  expect((await readPreview(page)).kv['preview.copiedAt']).toBe(before.kv['preview.copiedAt']);
});

test('14b. Reset turns the banner\'s buttons off itself while it runs, whoever asked for it (item 15)', async ({ page, context, isolation, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const p = await openPreview(context);
  expect((await bootOf(p)).status).toBe('ready');
  await quiet(p);
  await failWrites(p);
  // Asked for through the page's own function, not the banner's confirm button: the banner has not set its busy state, so only Reset's own does.
  const r = await p.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    const reset = document.getElementById('preview-reset');
    const yes = document.getElementById('preview-confirm-yes');
    const seen = [];
    const status = document.getElementById('preview-status');
    new MutationObserver(() => seen.push({ text: status.textContent, resetDisabled: reset.disabled, yesDisabled: yes.disabled }))
      .observe(status, { childList: true, characterData: true, subtree: true });
    const result = await b.preview.reset();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return { result, seen, after: { resetDisabled: reset.disabled, yesDisabled: yes.disabled } };
  });
  expect(r.result).toEqual({ status: 'failed', cause: 'storage' });
  expect(r.seen[0]).toEqual({ text: 'Resetting…', resetDisabled: true, yesDisabled: true });
  expect(r.seen.at(-1).text).toBe('Reset failed. Your preview is unchanged.');
  expect(r.after).toEqual({ resetDisabled: false, yesDisabled: false }); // the buttons come back when it ends
});

test('15. a store that opens read-only says why on the status line, in every engine (item 13) @smoke', async ({ page, context, isolation }) => {
  // A newer schema opens the store read-only ('schema-newer') whatever the engine can store, so this reaches the suffix in Chromium and Firefox too.
  const { list } = await seedApp(page, 'v1-classic-shared-files', { local: { 'hw.schema': '3' } });
  await isolation.begin(page);
  const p = await openPreview(context);
  expect((await bootOf(p)).status).toBe('ready');
  await expect(p.locator('#app-status')).toHaveText(`${items(objectItems(list).length)} Read-only (schema-newer).`);
});

test('9. a page without the exact marker boots in preview @smoke', async ({ page, context, isolation }, testInfo) => {
  const { blobs, list } = await seedApp(page, 'v1-classic-shared-files');
  await isolation.begin(page);
  const meta = /<meta name="mp-mode" content="[^"]*">/;
  const variants = {
    removed: '',
    REAL: '<meta name="mp-mode" content="REAL">',
    'real ': '<meta name="mp-mode" content="real ">',
    empty: '<meta name="mp-mode" content="">',
  };
  const count = objectItems(list).length;
  for (const [name, replacement] of Object.entries(variants)) {
    const p = await context.newPage();
    await p.route(`**${PREVIEW_URL}`, async (route) => {
      const response = await route.fetch();
      const headers = { ...response.headers() };
      for (const h of ['content-encoding', 'content-length', 'etag']) delete headers[h];
      const body = await response.text();
      expect(body, 'the page has the one marker').toMatch(meta);
      await route.fulfill({ status: response.status(), headers, body: body.replace(meta, replacement) });
    });
    await p.goto(PREVIEW_URL);
    expect(await waitBooted(p), name).toBe('ready');
    expect(await p.evaluate(() => document.documentElement.dataset.mpMode), name).toBe('preview');
    expect((await bootOf(p)).mode, name).toBe('preview');
    await expect(p.locator('#app-status'), name).toHaveText(blobs ? items(count) : `${items(count)}${READ_ONLY_FIRST_LOAD}`);
    await p.close();
    await waitPreviewLockFree(page);
  }
  if (!blobs) untestable(testInfo, NO_BLOB);
});
