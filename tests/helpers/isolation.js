// The isolation fixture (v1.3.1, roadmap section 4.10 "Enforced isolation"): every e2e test that opens the preview page uses it. A preview page
// works on a copy of the real profile and may write only its own database `mpPreview`; this fixture proves, after each such test, that
// the real storage did not change, and, through a call spy, that no preview page even tried.
//
//   import { test, expect } from '../../helpers/isolation.js';       // never `test` from '@playwright/test' in a spec that opens PREVIEW_URL
//
//   test('...', async ({ page, context, isolation }) => {
//     await seedApp(page, 'v1-classic-shared-files');                // seeds real storage; `page` stays at SEED_URL for the fixture
//     await isolation.begin(page);                                   // the "before" snapshot (after seeding, before the first preview page)
//     const p = await context.newPage();                             // a preview page is another page of the same context
//     await p.goto(PREVIEW_URL);
//     ...
//   });                                                              // teardown: every page closed, the "after" snapshot compared
//
// `isolation` is declared `{ auto: true }`, so every test of a spec that imports this `test` is watched whether or not it names the
// fixture. A test that never opens a preview page and never calls `begin` is not judged, and neither is one whose `javaScriptEnabled` is
// false (no script of the page can run, so nothing can write).
//
// The snapshot: every localStorage entry, the names of the databases (but `mpPreview`), and `masterProcrastinator`'s version, stores and
// records (a Blob as its size, type and SHA-256). It never creates a database: it opens `masterProcrastinator` only when
// `indexedDB.databases()` lists it, without a version (so no upgrade). `begin` and `pause` always snapshot from a page at SEED_URL (the blank
// page `seed()` uses), never from a page that runs an app: a page that is elsewhere is sent there first, the way `seed()` does it.
//
// Navigation watch: a preview navigation is any main-frame navigation whose pathname ends in `/next.html`, compared case-insensitively
// (PREVIEW_URL, and a `/__dev/ref/<name>/next.html` copy of an older commit). The teardown fails when one happened before `begin`, when one
// happened and `begin` was never called, and when one happened while paused.
//
// The call spy (an end state can't show a lock taken or a write undone before teardown): one init script on every page of the context acts
// only on a page whose pathname ends in `/next.html`. It wraps `Storage.prototype.setItem`, `removeItem` and `clear`; `LockManager.prototype
// .request` for any name but 'mp.preview'; `IDBFactory.prototype.deleteDatabase`; `IDBFactory.prototype.open` for `masterProcrastinator` with
// a version argument other than 1; and `IDBDatabase.prototype.transaction` with mode 'readwrite' on a connection named
// `masterProcrastinator`. Each wrapper reports (a kind and a name: the method, the lock or database name, a key's name; never a value or a
// record) through a binding the fixture adds with `context.exposeBinding`, then calls the original, so the page behaves as it would. The
// teardown fails on any report, paused or not, whenever the test made a preview navigation. A test's own init script that replaces a wrapper
// (a broken `open`) never adds an allowance.
//
// `await isolation.pause(page)` brackets a real write a test makes on purpose between two preview phases: it fails at once when a page of the
// context is on a preview page, snapshots, fails at once with the diff when it differs from the "before" snapshot, and then pauses the check;
// the next `begin` takes a new "before" snapshot and ends the pause. A test left paused is judged only up to the pause.
//
// A preview spec uses the test's own context (`context.newPage()`), never `browser.newContext()`: the fixture watches one context. A context
// option a test needs (JavaScript off) comes from `test.use` in a describe block.

import { test as base, expect } from '@playwright/test';
import { SEED_URL } from './urls.js';
import { isolationDiff } from './isolation-diff.js';

export { expect };

const BINDING = '__mpIsolationSpy';

/** Runs in the page: the snapshot. Never creates a database. */
async function snapshotInPage() {
  const local = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    local.push([key, localStorage.getItem(key)]);
  }
  local.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
  const listed = await indexedDB.databases();
  const databases = listed.map((d) => d.name).filter((n) => n !== 'mpPreview').sort();
  let db = null;
  if (listed.some((d) => d.name === 'masterProcrastinator')) {
    const handle = await new Promise((resolve, reject) => {
      const request = indexedDB.open('masterProcrastinator'); // no version: no upgrade
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const stores = [...handle.objectStoreNames].sort();
      const records = [];
      for (const store of stores) {
        let all = null;
        let lastError = null;
        for (let attempt = 0; attempt < 3 && all === null; attempt++) {
          try {
            const rows = await new Promise((resolve, reject) => {
              const request = handle.transaction(store, 'readonly').objectStore(store).getAll();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(request.error);
            });
            const out = [];
            for (const row of rows) {
              const data = {};
              for (const [k, v] of Object.entries(row)) {
                if (v instanceof Blob) {
                  const digest = await crypto.subtle.digest('SHA-256', await v.arrayBuffer());
                  data[k] = { size: v.size, type: v.type, sha256: [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') };
                } else {
                  data[k] = v;
                }
              }
              out.push({ store, id: row.id, data });
            }
            all = out;
          } catch (err) {
            lastError = err;
          }
        }
        if (all === null) throw lastError;
        records.push(...all);
      }
      records.sort((x, y) => (`${x.store}/${x.id}` < `${y.store}/${y.id}` ? -1 : `${x.store}/${x.id}` > `${y.store}/${y.id}` ? 1 : 0));
      db = { version: handle.version, stores, records };
    } finally {
      handle.close();
    }
  }
  return { local, databases, db };
}

/** Runs in every page of the context, before the page's own scripts. It acts only on a preview page. */
function installSpy(binding) {
  if (!/\/next\.html$/i.test(location.pathname)) return;
  const report = (kind, name) => {
    try {
      window[binding](kind, String(name));
    } catch {
      // the binding is gone (the page is closing)
    }
  };
  const wrap = (proto, method, before) => {
    const original = proto[method];
    if (typeof original !== 'function') return;
    proto[method] = function wrapped(...args) {
      try {
        before.call(this, ...args);
      } catch {
        // a spy never breaks the page
      }
      return original.apply(this, args);
    };
  };
  wrap(Storage.prototype, 'setItem', (key) => report('Storage.setItem', key));
  wrap(Storage.prototype, 'removeItem', (key) => report('Storage.removeItem', key));
  wrap(Storage.prototype, 'clear', () => report('Storage.clear', ''));
  wrap(LockManager.prototype, 'request', (name) => {
    if (name !== 'mp.preview') report('LockManager.request', name);
  });
  wrap(IDBFactory.prototype, 'deleteDatabase', (name) => report('IDBFactory.deleteDatabase', name));
  wrap(IDBFactory.prototype, 'open', (name, ...rest) => {
    if (name === 'masterProcrastinator' && rest.length > 0 && rest[0] !== 1) report('IDBFactory.open(version)', name);
  });
  wrap(IDBDatabase.prototype, 'transaction', function check(_stores, mode) {
    if (mode === 'readwrite' && this.name === 'masterProcrastinator') report('IDBDatabase.transaction(readwrite)', this.name);
  });
}

const isPreviewPath = (url) => {
  try {
    return /\/next\.html$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
};

async function onSeedPage(page) {
  if (new URL(page.url()).pathname === SEED_URL) return;
  const pattern = `**${SEED_URL}`;
  await page.route(pattern, (route) => route.fulfill({
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><meta charset="utf-8"><title>seed</title>',
  }));
  try {
    await page.goto(SEED_URL);
  } finally {
    await page.unroute(pattern);
  }
}

async function snapshotFrom(page) {
  await onSeedPage(page);
  return page.evaluate(snapshotInPage);
}

export const test = base.extend({
  isolation: [async ({ context, javaScriptEnabled }, use) => {
    const st = {
      begun: false,
      paused: false,
      before: null,
      navigatedBeforeBegin: 0,
      navigatedWhilePaused: 0,
      navigated: 0,
      reports: [],
      problems: [],
    };

    if (javaScriptEnabled === false) {
      await use({
        async begin() {},
        async pause() {},
      });
      return;
    }

    await context.exposeBinding(BINDING, (_source, kind, name) => {
      st.reports.push(`${kind}: ${name}`);
    });
    await context.addInitScript(installSpy, BINDING);

    const watched = new WeakSet();
    const watch = (page) => {
      if (watched.has(page)) return;
      watched.add(page);
      page.on('framenavigated', (frame) => {
        if (frame !== page.mainFrame() || !isPreviewPath(frame.url())) return;
        st.navigated += 1;
        if (!st.begun) st.navigatedBeforeBegin += 1;
        if (st.paused) st.navigatedWhilePaused += 1;
      });
    };
    for (const page of context.pages()) watch(page);
    context.on('page', watch);

    const api = {
      async begin(page) {
        st.before = await snapshotFrom(page);
        st.begun = true;
        st.paused = false;
      },
      async pause(page) {
        if (!st.begun) throw new Error('isolation.pause: call isolation.begin first');
        const open = context.pages().filter((p) => !p.isClosed() && isPreviewPath(p.url()));
        if (open.length > 0) throw new Error('isolation.pause: a preview page is still open; close it before pausing');
        const now = await snapshotFrom(page);
        const lines = isolationDiff(st.before, now);
        if (lines.length > 0) throw new Error(`isolation.pause: real storage changed before the pause:\n  ${lines.join('\n  ')}`);
        st.paused = true;
      },
    };

    await use(api);

    // The teardown.
    const failures = [];
    if (st.navigatedBeforeBegin > 0) failures.push('isolation: a preview page was opened before isolation.begin was called');
    if (st.navigated > 0 && !st.begun) failures.push('isolation: a preview page was opened but isolation.begin was never called');
    if (st.navigatedWhilePaused > 0) failures.push('isolation: a preview page was opened while the check was paused');
    if (st.navigated > 0 && st.reports.length > 0) {
      failures.push(`isolation: a preview page called ${st.reports.length} guarded API(s):\n  ${st.reports.join('\n  ')}`);
    }
    if (st.begun && !st.paused) {
      for (const page of context.pages()) await page.close({ runBeforeUnload: false }).catch(() => {});
      const last = await context.newPage();
      try {
        const after = await snapshotFrom(last);
        const lines = isolationDiff(st.before, after);
        if (lines.length > 0) failures.push(`isolation: real storage changed during the test:\n  ${lines.join('\n  ')}`);
      } finally {
        await last.close({ runBeforeUnload: false }).catch(() => {});
      }
    }
    if (failures.length > 0) throw new Error(failures.join('\n'));
  }, { auto: true }],
});
