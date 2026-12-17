// The new app's boot (roadmap section 3, "Modules", and section 4.10; v1.3.1). The page's one module: it runs when it is imported and
// exports `boot`, a promise that resolves a frozen { status, mode, version, build, store, preview, cause } and never rejects.
//
// The page declares its mode (`<meta name="mp-mode">`, read by `modeOf`: only the exact content `real` is real mode, anything else is the
// preview, the mode that cannot touch real data). Preview mode works on a copy of the real profile held in memory and written back to the
// preview database; real mode (the dev-only /real.html until the switch-over) works on the real storage through the store.
//
// Order: the mode; in preview mode the single-tab lock and the copy; the store and the first-load steps (`load`); one render; `ready`;
// the inline move (once); then the 20-minute tick and the listeners. Storage is reached only through the adapters (src/core/adapters.js and
// db.js); this file names no storage API. An expected failure is a status, never a throw; an unexpected error sets `failed` with cause
// `unexpected`, resolves `boot` and is rethrown from a timer, so it is still a page error. A failed page stops writing.
//
// `mp.classic` (the version choice, D26) is never read or written here.

import { LOCK_PREVIEW, createAdapters, createLocalAdapter } from './core/adapters.js';
import { openFileStore } from './core/db.js';
import { createStore } from './core/store.js';
import { createFirstLoad, dailyTick } from './core/migrate.js';
import { moveInlineFiles } from './core/inline.js';
import { copyEntriesOf, copyFromKv, createCopyWriter, createMemoryStorage, modeOf } from './core/preview.js';
import { wirePreviewBanner } from './ui/preview-banner.js';
import { version, build } from './version.js';

export const PERIOD_MS = 20 * 60 * 1000;

const SAVE_FAILED_TEXT = "Couldn't save the preview's changes. They will be lost when this tab closes.";
const RESET_FAILED_TEXT = 'Reset failed. Your preview is unchanged.';

const html = document.documentElement;
const mode = modeOf(document.querySelector('meta[name="mp-mode"]')?.content);
html.dataset.mpMode = mode;

/** An error is thrown again from a timer, so it is still a page error whatever the caller's own step does. */
function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

const banner = wirePreviewBanner(document, { onReset: () => reset() });
if (mode === 'real') banner.hide(); // the real app has no preview banner

// What the page holds. `dead` turns every listener and timer into a no-op (a failed page, or one that left for the back/forward cache).
const S = {
  dead: false,
  adapters: null,
  store: null,
  fl: null,
  files: null,
  writer: null,
  interval: null,
  releaseLock: () => {},
  resetting: false,
  preview: null,
};

function setBootStatus(status) {
  html.dataset.mpBoot = status;
}

function hideFallback() {
  const el = document.getElementById('boot-fallback');
  if (el !== null) el.hidden = true;
}

function result(status, extra = {}) {
  return Object.freeze({
    status,
    mode,
    version,
    build,
    store: extra.store ?? null,
    preview: extra.preview ?? null,
    cause: extra.cause ?? null,
  });
}

/** A failed page stops writing (and keeps `mp.preview` if it holds it). */
function stopWriting() {
  S.dead = true;
  if (S.interval !== null) {
    clearInterval(S.interval);
    S.interval = null;
  }
  if (S.writer !== null) {
    S.writer.flush(); // its transaction is made in this step; never rejects
    S.writer.stop(); // never rejects
  }
  if (S.store !== null) S.store.close().catch(throwLater);
  if (S.files !== null) S.files.close(); // IndexedDB closes it after the pending transactions
}

function failed(cause, err) {
  stopWriting();
  setBootStatus('failed');
  if (mode === 'preview') banner.showFailed();
  if (cause === 'unexpected' && err !== undefined) throwLater(err);
  return result('failed', { cause });
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The render: one status line
// ------------------------------------------------------------------------------------------------------------------------------------

function render() {
  const store = S.store;
  if (store === null) return;
  const n = store.tasks().views.length;
  const readOnly = store.state().readOnly;
  const text = `Loaded ${n} ${n === 1 ? 'item' : 'items'}.${readOnly ? ` Read-only (${readOnly}).` : ''}`;
  const status = document.getElementById('app-status');
  if (status !== null && status.textContent !== text) status.textContent = text;
  const app = document.getElementById('app');
  if (app !== null && app.dataset.count !== String(n)) app.dataset.count = String(n);
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The preview's single-tab lock and its copy
// ------------------------------------------------------------------------------------------------------------------------------------

/**
 * Take `mp.preview` if no other tab holds it. Resolves true when this page holds it (until `S.releaseLock` runs), false when another tab
 * does. The request's own promise settles only at the release, so it is never awaited; a rejection before the grant rejects this promise.
 */
function takePreviewLock(adapters) {
  return new Promise((resolve, reject) => {
    adapters.locks
      .request(LOCK_PREVIEW, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        if (lock === null) return undefined;
        return new Promise((release) => {
          S.releaseLock = () => {
            S.releaseLock = () => {};
            release();
          };
        });
      })
      .catch(reject); // after the grant, a rejection can no longer change the promise
  });
}

function onWriterState(state) {
  if (S.resetting) return;
  banner.showStatus(state.failed !== null ? SAVE_FAILED_TEXT : '');
}

async function startPreview(adapters) {
  if (adapters.locks.kind !== 'web') {
    banner.showUnsupported();
    hideFallback();
    setBootStatus('unsupported');
    return { done: result('unsupported') };
  }
  const granted = await takePreviewLock(adapters);
  if (!granted) {
    banner.showSecondTab();
    hideFallback();
    setBootStatus('second-tab');
    return { done: result('second-tab') };
  }

  let files;
  try {
    files = await openFileStore(adapters);
  } catch {
    return { done: failed('open') };
  }
  S.files = files;

  let copy;
  try {
    copy = copyFromKv(await files.kv.entries());
  } catch {
    return { done: failed('read') };
  }
  let entries = copy.entries;
  if (copy.copiedAt === null) {
    // The first open: the copy of the real profile, written in one transaction.
    try {
      entries = copyEntriesOf(adapters.local);
      await files.replacePreview(entries, { copiedAt: Date.now() });
    } catch {
      return { done: failed('copy') };
    }
  }

  const mem = createMemoryStorage(entries, { onWrite: (key) => S.writer.note(key) });
  S.writer = createCopyWriter({ read: (key) => mem.getItem(key), write: (ops) => files.kv.write(ops), onState: onWriterState });
  // A private event target: no real `storage` event ever reaches the preview's store.
  const local = createLocalAdapter({ storage: mem, events: new EventTarget() });
  return { local };
}

/** Reset from real data (the banner's confirmed step): the copy replaced whole, then a reload. Resolves { status, cause? }, never rejects. */
async function reset() {
  S.resetting = true;
  banner.setBusy(true);
  banner.showStatus('Resetting…');
  try {
    await S.store.close(); // its last writes reach the memory storage and are noted
    await S.writer.flush(); // and the old copy, so a failed Reset leaves the preview unchanged
    await S.writer.stop(); // no queued flush can write after this
    const entries = copyEntriesOf(S.adapters.local);
    await S.files.replacePreview(entries, { copiedAt: Date.now() });
  } catch (err) {
    S.dead = true; // the store is closed: nothing in this page runs on any more
    if (S.interval !== null) {
      clearInterval(S.interval);
      S.interval = null;
    }
    banner.showStatus(RESET_FAILED_TEXT);
    banner.showReload();
    banner.setBusy(false);
    const mistake = err instanceof TypeError; // ours (a wrong argument), never a browser failure
    if (mistake) throwLater(err);
    return Object.freeze({ status: 'failed', cause: mistake ? 'unexpected' : 'storage' });
  }
  reloadPage();
  return Object.freeze({ status: 'reloading' });
}

function reloadPage() {
  S.releaseLock();
  location.reload();
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The boot
// ------------------------------------------------------------------------------------------------------------------------------------

async function start() {
  const adapters = createAdapters({ mode });
  S.adapters = adapters;
  let local = adapters.local;

  if (mode === 'preview') {
    const prepared = await startPreview(adapters);
    if (prepared.done !== undefined) return prepared.done; // unsupported, second-tab or failed
    local = prepared.local;
  }

  const store = createStore({ adapters, local, app: version, build });
  S.store = store;
  const fl = createFirstLoad({ app: version, build });
  S.fl = fl;
  await store.load({ backups: fl.backups, migrate: fl.migrate });

  store.on('change', render);
  store.on('state', render);
  render();
  hideFallback();
  setBootStatus('ready');
  if (mode === 'preview') banner.showReset();

  const preview = mode === 'preview'
    ? Object.freeze({
      flush: () => S.writer.flush(),
      reset: () => reset(),
      state: () => S.writer.state(),
    })
    : null;
  S.preview = preview;

  // The inline move, once, after the first render; the store's own `inline` state says what happened.
  moveInlineFiles(store).catch(throwLater);

  S.interval = setInterval(() => {
    if (S.dead) return;
    dailyTick(store, fl).catch(throwLater);
    store.maintain().catch(throwLater);
  }, PERIOD_MS);

  return result('ready', { store, preview });
}

async function run() {
  try {
    return await start();
  } catch (err) {
    return failed('unexpected', err);
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The listeners
// ------------------------------------------------------------------------------------------------------------------------------------

// Preview: the copy is written back soon after a change (the writer's timer); leaving the tab flushes it at once, best effort.
// A page that goes to the back/forward cache gives up everything in one synchronous step (a frozen page runs no promise
// continuation) and reloads when it is restored, so it never holds `mp.preview` while nobody can see it.
// Real mode: a page that becomes visible or is restored looks at the stored list again.
document.addEventListener('visibilitychange', () => {
  if (mode === 'preview') {
    if (document.visibilityState === 'hidden' && S.writer !== null) S.writer.flush();
  } else if (document.visibilityState === 'visible' && !S.dead && S.store !== null) {
    S.store.resync();
  }
});

window.addEventListener('pagehide', (e) => {
  if (mode !== 'preview') return;
  if (S.writer !== null) S.writer.flush(); // its transaction is made in this step when no write is in flight
  if (!e.persisted) return;
  S.dead = true;
  if (S.interval !== null) {
    clearInterval(S.interval);
    S.interval = null;
  }
  if (S.writer !== null) S.writer.stop();
  if (S.store !== null) S.store.close().catch(throwLater);
  S.releaseLock();
  if (S.files !== null) S.files.close();
});

window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  if (mode === 'preview') location.reload();
  else if (!S.dead && S.store !== null) S.store.resync();
});

/** The boot, as a promise that never rejects. */
export const boot = run();
