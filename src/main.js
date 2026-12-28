// The new app's boot (roadmap section 3, "Modules", and section 4.10; v1.3.1). The page's one module: it runs when it is imported and
// exports `boot`, a promise that resolves a frozen { status, mode, version, build, store, preview, theme, firstLoad, particles, list, tasks, io, exporter, copy, updates, reminders, cause } and never rejects.
//
// The page declares its mode (`<meta name="mp-mode">`, read by `modeOf`: only the exact content `real` is real mode, anything else is the
// preview, the mode that cannot touch real data). Preview mode works on a copy of the real profile held in memory and written back to the
// preview database; real mode (the page at / since the switch-over, `index.html`) works on the real storage through the store.
//
// Order: the mode; the banner; the theme engine and the shell; in preview mode the single-tab lock and the copy; the theme engine attached to
// the mode's storage (it only reads); the store and the first-load steps (`load`); one render; `ready` (the engine connected to the store, Settings,
// the first-load dialogs of real mode); the inline move (once); the particle field and its control (v1.3.4, same step); the list (v1.3.6, same step as `ready`: the blob cache, the sort, type-filter and (v1.4.1) "Show date created" controls and `createList`, which also gets the hold of a checked-off task, which builds the search bar and subscribes to the store itself, and the `N` key, v1.3.7; v1.4.3: select mode over the list, and Esc, item 12); the calendar's month and week and the List | Calendar switch (v1.5.0, same step, after the list: the view's and (v1.5.1) Month | Week's setting controls, `createMonth` over `list.openItem` and (v1.5.2) the list's `rescheduleCheck` and `reschedule`, whose `refresh` rides the list's clock, and `createViewSwitch`, which shows the stored view and reads it only now; (v1.5.3) `createRail`, the rail and the block below 1200 px, drawn after each draw of the list); the data surfaces (v1.3.8, same step: the storage readout, `createIO`, the page's one exporter and Ctrl+S, the notices, the old-tab question, and in real mode the preview copy, whose check runs in the background); then the 20-minute tick and the listeners. Storage is reached only through the adapters (src/core/adapters.js and
// db.js); this file names no storage API. An expected failure is a status, never a throw; an unexpected error sets `failed` with cause
// `unexpected`, resolves `boot` and is rethrown from a timer, so it is still a page error. A failed page stops writing.
//
// v1.7.0 (items 4 and 5): in real mode the page also asks whether another build is deployed (src/net/updates.js): at boot, when it is focused or looked at
// again, and at each tick, which checks first and only then maintains. A `different` verdict goes to the update prompt's `outdated()`, the one entry that
// marks the store and shows the prompt. Preview mode has no check and its tick is as it was.
//
// v1.7.1 (item 4): and has a service worker (src/net/worker.js), started at `ready` and told of every check: it is registered only after the first good one.
// Its page is reloaded only by the prompt's safe path (src/ui/update-prompt.js), in every tab once another build was taken.
//
// v1.8.2 (item 3): and has the reminders' engine (src/net/reminders.js), which makes no request while this browser isn't unlocked. This file only tells it when: at
// `ready` (not awaited), at the tick after its update check, when the page is shown again or hidden, and at `online`; and shows its one message, that the device was forgotten.
//
// `mp.classic` (the version choice, D26) is never read or written here: src/boot/classic.js reads it before this module loads (a page it is sending
// away carries the `data-mp-leaving` marker, which `start()` honours with the status `leaving`), and Settings > About, given `local`, writes it.
// v1.7.1 (item 6): one it kept here because the device is offline carries `data-mp-classic-offline`, and a toast says why.
//
// v1.7.2: that script also hears a rollback's `mp-retire` and looks for a newer build when this page doesn't boot. Three events on `window` join the two:
// `mp-boot`, this module's last statement (every module has run and the shell is there; nothing of IndexedDB is waited for); `mp-boot-failed`, when `start()`
// threw after it; and its `mp-retire`, which this page answers with the prompt's safe path (`onRetire`). Nothing that can throw stands between `run()` and
// `mp-boot`: a page that isn't booted is never in use.

import { LOCK_PREVIEW, createAdapters, createLocalAdapter, createPreviewCopyAdapter } from './core/adapters.js';
import { openFileStore } from './core/db.js';
import { createIO } from './core/io.js';
import { createPreviewCopy } from './core/previewcopy.js';
import { createStorageInfo } from './core/storage.js';
import { createStore } from './core/store.js';
import { KEYS } from './core/schema.js';
import { localDate } from './core/time.js';
import { createFirstLoad, dailyTick } from './core/migrate.js';
import { moveInlineFiles } from './core/inline.js';
import { copyEntriesOf, copyFromKv, createCopyWriter, createMemoryStorage, modeOf } from './core/preview.js';
import { wirePreviewBanner } from './ui/preview-banner.js';
import { shownText, watchErrors } from './net/feedback.js';
import { FEEDBACK_WORDS, createFeedback } from './ui/dialog-feedback.js';
import { createUpdates } from './net/updates.js';
import { createWorker } from './net/worker.js';
import { createReminders } from './net/reminders.js';
import { createUpdatePrompt } from './ui/update-prompt.js';
import { createShell } from './ui/shell.js';
import { ACTION_TOAST_MS, setErrorAction, showToast } from './ui/toasts.js';
import { closeMenu, isMenuOpen, openMenu } from './ui/menus.js';
import { createThemeEngine, THEME_FORCED, THEME_NOT_SAVED } from './theme/engine.js';
import { openSettings, otherDialogOnTop } from './ui/settings/dialog.js';
import { createField } from './fx/particles.js';
import { createParticleControl } from './fx/control.js';
import { createBlobCache } from './core/blobs.js';
import { raster } from './ui/raster.js';
import {
  CREATED_NOT_SAVED, SEARCH_NOT_SAVED, createCalendarModeControl, createCreatedControl, createFilterControl, createSortControl, createToolbarSearchControl, createViewControl,
} from './ui/sort.js';
import { createMonth } from './ui/calendar/month.js';
import { createRail } from './ui/rail.js';
import { CALENDAR_WORDS } from './ui/calendar/model.js';
import { createViewSwitch } from './ui/view.js';
import { createList } from './ui/list.js';
import { COMPLETE_HOLD_MS, WORDS, storeReason } from './ui/list-model.js';
import { taskDialogState } from './ui/dialog-task.js';
import { wireExportKey, wireNewKey, wireSelectEsc } from './ui/keyboard.js';
import { createSelectMode } from './ui/select-mode.js';
import { dragActive } from './ui/pointer-drag.js';
import { runFirstLoad } from './ui/firstload.js';
import { createExporter } from './ui/exporter.js';
import { createNotices } from './ui/notices.js';
import { watchForeign } from './ui/foreign.js';
import { version, build } from './version.js';

export const PERIOD_MS = 20 * 60 * 1000;
/** How long after an `mp-retire` a load may still wait (for another tab's lock) before the page reloads itself. */
const RETIRE_WAIT_MS = 30_000;

const SAVE_FAILED_TEXT = "Couldn't save the preview's changes. They will be lost when this tab closes.";
const RESET_FAILED_TEXT = 'Reset failed. Your preview is unchanged.';
const RESET_UNSAVED_TEXT = "Reset didn't run, and the preview's latest changes couldn't be saved. They will be lost when this tab closes.";
const RESET_SAVED_LATER_TEXT = "Reset didn't run. The preview's latest changes are saved now. Reload to go on.";

const FORGOTTEN_TEXT = 'Reminders stopped: this device was forgotten.';
const CLASSIC_OFFLINE_TEXT = 'Classic needs a connection — showing the new version';

const html = document.documentElement;
const mode = modeOf(document.querySelector('meta[name="mp-mode"]')?.content);
html.dataset.mpMode = mode;

/** An error is thrown again from a timer, so it is still a page error whatever the caller's own step does. */
function throwLater(err) {
  setTimeout(() => {
    throw err;
  }, 0);
}

// Send feedback (v1.9.0): the log of uncaught errors listens from here on, and the form needs no store, so a page that couldn't start can still be reported.
const errors = watchErrors(window);
const feedback = createFeedback(document, { version, build, errors });
/**
 * The footer's button, the ⋯ item and Report this. The form is Settings' Feedback tab (v2.0.0): Settings opens on it, or switches to it, unless the form is showing
 * already. A page with no Settings (it never got ready, or it is dead), and one with another dialog on top (a task dialog, a question), get the form's own dialog:
 * a new one, or, where the Feedback tab under that dialog holds the form, that same form.
 */
function openFeedback(request) {
  if (!feedback.isOpen()) S.showFeedbackTab?.();
  feedback.open(request);
}
// Report this (item 5): every error message without a button of its own offers the form, started with what the app said. A theme's name is taken out of it,
// the two sentences that name one of the app's own switches stay. None while the form is showing and in reach.
setErrorAction((text, opener) => (feedback.isOpen() ? null : {
  label: FEEDBACK_WORDS.report,
  run: () => openFeedback({ shown: shownText(text, [CREATED_NOT_SAVED, SEARCH_NOT_SAVED]), back: opener }),
}));

const banner = wirePreviewBanner(document, { onReset: () => reset() });
if (mode === 'real') banner.hide(); // the real app has no preview banner

// The theme engine (v1.3.3): the page shows `tokens.css`'s Midnight until `attach` reads the stored theme; only a user's pick (🌗 or a tile in
// Settings) writes a theme key, through the store once it is connected (before that, or in a page that never gets ready, 🌗 applies to the page
// only). The shell's header, strip and toolbar are static markup that this fills and wires.
const theme = createThemeEngine(document);

/**
 * The toolbar ⋯ menu (v1.3.6, F3's order, the items of later versions left out): where search, filter and sort went, then (v1.3.8) Export all tasks, then Settings,
 * then (v1.9.0) Send feedback.
 * v1.4.1 (item 10): it starts with "Show date created", a checkbox item over the page's `created` control (F3), then a separator. v1.4.3 (item 12): "Select items" (hint
 * `multi-select`; "Exit select mode" while select mode is on) is first, above "Show date created", with no separator between them.
 * "Filter…" (hint `by type`, v1.4.0) opens the search bar on the type select. Export is the page's one exporter: disabled with a
 * reason while an export runs. v1.5.0 (item 10): Select items, Search…, Filter… and Sort… show the list first (a press on List), and in the calendar "Show date
 * created" is disabled with `createdReason`.
 */
function moreItems(settings) {
  const exporting = S.exporter !== null && S.exporter.running();
  const selecting = S.select !== null && S.select.selecting();
  const inCalendar = S.view !== null && S.view.view() === 'calendar';
  // v1.5.0 (item 10): what lives in the list goes there first, as a press on List (so it stores `view: 'list'`).
  const inList = (fn) => () => {
    if (S.view !== null && !S.dead) S.view.showList();
    fn();
  };
  return [
    { label: selecting ? WORDS.menuSelectExit : WORDS.menuSelect, hint: WORDS.menuSelectHint, onSelect: inList(() => { if (S.select !== null && !S.dead) S.select.toggle(); }) },
    // Only the list's cards show the date, so the calendar greys it out, its check still saying what is stored.
    { label: 'Show date created', checked: S.created.state().on, onSelect: toggleCreated, disabled: inCalendar, reason: CALENDAR_WORDS.createdReason },
    '-',
    { heading: 'Where did these go?' },
    { label: 'Search tasks…', hint: 'search bar', onSelect: inList(() => S.list.openSearch('search')) },
    { label: 'Filter…', hint: 'by type', onSelect: inList(() => S.list.openSearch('type')) },
    { label: 'Sort…', hint: 'manual by default', onSelect: inList(() => S.list.openSearch('sort')) },
    '-',
    { label: 'Export all tasks', hint: 'Ctrl+S', onSelect: () => S.exporter.run(), disabled: exporting, reason: 'An export is running.' },
    { label: 'Settings', onSelect: settings },
    { label: FEEDBACK_WORDS.title, onSelect: openFeedback },
  ];
}

/** The ⋯ item and Settings' switch change the same value; a change that could not be stored stays on the page and says so (the particle switch's rule). */
function toggleCreated() {
  const control = S.created;
  control.change(!control.state().on).then((res) => {
    if (res.status === 'failed') showToast(document, { text: CREATED_NOT_SAVED, kind: 'error' });
  });
}

/** A pick that could not be stored keeps its theme on this page and says so (`page-only` shows nothing); 🌗 under forced dark says why it did nothing. */
function showFailure(res) {
  if (res.status === 'failed') showToast(document, { text: THEME_NOT_SAVED, kind: 'error' });
  if (res.status === 'forced') showToast(document, { text: THEME_FORCED });
}

const shell = createShell(document, { onToggleTheme: () => theme.toggle().then(showFailure), onFeedback: openFeedback });

// What the page holds. `dead` turns every listener and timer into a no-op (a failed page, or one that left for the back/forward cache).
// `left` is set only by a persisted `pagehide`: the page has released `mp.preview`, so it must create no transaction, store or writer
// from then on, whichever await of the boot or of a Reset it was in (a frozen page runs its continuations after the restore).
// `retired` is set by an `mp-retire` (v1.7.2): this page's build is going away.
// `resetUnsaved` is set when a Reset stopped because the last flush failed: the writer is still retrying, and its state is the status line.
const S = {
  dead: false,
  left: false,
  retired: false,
  resetUnsaved: false,
  adapters: null,
  store: null,
  fl: null,
  files: null,
  writer: null,
  interval: null,
  releaseLock: () => {},
  resetting: false,
  preview: null,
  particles: null,
  sort: null,
  filter: null,
  created: null,
  search: null,
  list: null,
  select: null,
  viewControl: null,
  modeControl: null,
  month: null,
  view: null,
  rail: null,
  storage: null,
  io: null,
  exporter: null,
  copy: null,
  data: null,
  notices: null,
  foreign: null,
  updates: null,
  prompt: null,
  worker: null,
  reminders: null,
  showFeedbackTab: null,
};

function setBootStatus(status) {
  html.dataset.mpBoot = status;
}

function hideFallback() {
  const el = document.getElementById('boot-fallback');
  if (el !== null) el.hidden = true;
}

/** The fallback block again: the start failed after it was hidden, and the page would look like an empty list. */
function showFallback() {
  const el = document.getElementById('boot-fallback');
  if (el !== null) el.hidden = false;
}

function result(status, extra = {}) {
  return Object.freeze({
    status,
    mode,
    version,
    build,
    store: extra.store ?? null,
    preview: extra.preview ?? null,
    theme,
    firstLoad: extra.firstLoad ?? null,
    particles: extra.particles ?? null,
    list: extra.list ?? null,
    tasks: extra.tasks ?? null,
    io: extra.io ?? null,
    exporter: extra.exporter ?? null,
    copy: extra.copy ?? null,
    updates: extra.updates ?? null,
    reminders: extra.reminders ?? null,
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

/**
 * Close, in this step, every connection that can write `mpPreview`: this page's own and the store's (`store.close()` closes that one only
 * after the store is idle, and a backups-hook put or a tick's `b_daily_` put inside the lock would land in that wait, over a database that
 * another tab may hold by then). A transaction on a closed connection rejects, which the file layer and the store give as a failed result.
 */
function closeConnections() {
  if (S.store !== null) S.store.fileStore()?.close();
  if (S.files !== null) S.files.close();
}

/**
 * The page left for the back/forward cache while a step of the boot (or a Reset) was awaiting: the pagehide handler released `mp.preview`.
 * Close what this step opened (a second close is harmless), give the lock up if its grant came after the handler ran, write nothing and
 * resolve a final status that is not `ready`; a restored page reloads on `pageshow` and boots again.
 */
function leave() {
  S.releaseLock();
  if (S.writer !== null) S.writer.stop();
  if (S.store !== null) S.store.close().catch(throwLater);
  closeConnections();
  setBootStatus('failed');
  return result('failed', { cause: 'hidden' });
}

function failed(cause, err) {
  stopWriting();
  setBootStatus('failed');
  if (mode === 'preview') banner.showFailed();
  if (cause === 'unexpected' && err !== undefined) throwLater(err);
  return result('failed', { cause });
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The render: the status line and the shell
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
  shell.render(store.tasks().views, Date.now());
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
  if (S.resetUnsaved) {
    banner.showStatus(state.failed !== null ? RESET_UNSAVED_TEXT : RESET_SAVED_LATER_TEXT);
    return;
  }
  if (S.resetting || S.dead) return; // a failed page's "couldn't start" and a Reset's own words are never overwritten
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
  if (granted && S.left) return { done: leave() }; // the page left before the grant came: it gives the lock back at once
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
    if (S.left) return { done: leave() };
    return { done: failed('open') };
  }
  S.files = files;
  if (S.left) return { done: leave() };

  let copy;
  try {
    copy = copyFromKv(await files.kv.entries());
  } catch {
    if (S.left) return { done: leave() };
    return { done: failed('read') };
  }
  if (S.left) return { done: leave() };
  let entries = copy.entries;
  if (copy.copiedAt === null) {
    // The first open: the copy of the real profile, written in one transaction (never after the lock is given up).
    try {
      entries = copyEntriesOf(adapters.local);
      await files.replacePreview(entries, { copiedAt: Date.now() });
    } catch {
      if (S.left) return { done: leave() };
      return { done: failed('copy') };
    }
    if (S.left) return { done: leave() };
  }

  const mem = createMemoryStorage(entries, { onWrite: (key) => S.writer.note(key) });
  S.writer = createCopyWriter({ read: (key) => mem.getItem(key), write: (ops) => files.kv.write(ops), onState: onWriterState });
  // A private event target: no real `storage` event ever reaches the preview's store.
  const local = createLocalAdapter({ storage: mem, events: new EventTarget() });
  return { local };
}

/** Reset from real data (the banner's confirmed step): the copy replaced whole, then a reload. Resolves { status, cause? }, never rejects. */
async function reset() {
  if (S.dead) return Object.freeze({ status: 'failed', cause: S.left ? 'hidden' : 'dead' }); // nothing runs on in a dead page
  S.resetting = true;
  banner.setBusy(true);
  banner.showStatus('Resetting…');
  const gone = () => Object.freeze({ status: 'failed', cause: 'hidden' }); // pagehide(persisted) gave `mp.preview` up: write no more
  try {
    await S.store.close(); // its last writes reach the memory storage and are noted
    if (S.left) return gone();
    const flushed = await S.writer.flush(); // and the old copy, so a failed Reset leaves the preview unchanged
    if (S.left) return gone();
    if (flushed.status === 'failed') {
      // The latest changes never reached the copy: Reset does not run, and the writer is left retrying (never stopped here). The store is
      // closed, so the page runs on no more; the status line follows the writer from now on.
      S.dead = true;
      S.resetting = false;
      S.resetUnsaved = true;
      if (S.interval !== null) {
        clearInterval(S.interval);
        S.interval = null;
      }
      banner.showStatus(RESET_UNSAVED_TEXT);
      banner.showReload();
      banner.setBusy(false);
      return Object.freeze({ status: 'failed', cause: 'unsaved' });
    }
    await S.writer.stop(); // no queued flush can write after this
    if (S.left) return gone();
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
  if (S.left) return gone(); // the replace landed while the lock was held; the restored page reloads on pageshow
  reloadPage();
  return Object.freeze({ status: 'reloading' });
}

/**
 * Reload. In real mode the page takes no input from here on: the browser leaves it usable until the new document comes, and what was begun then would be
 * lost. `S.dead` stops the keys and the listeners, the blur a key press on the focused button, `inert` the rest. An Undo toast's Ctrl+Z (Cmd+Z) asks none of
 * these, so it is stopped here, outside a dialog; no other key is, and nothing is prevented (F5, Ctrl+R and Ctrl+S work). An open dialog stays as it is
 * (Settings, at About's Reload).
 */
function reloadPage() {
  S.releaseLock();
  if (mode === 'real') {
    S.dead = true;
    const focused = document.activeElement;
    if (focused !== null && focused.closest('dialog') === null) focused.blur();
    document.body.inert = true;
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && e.target.closest?.('dialog') === null) e.stopImmediatePropagation();
    }, true);
  }
  location.reload();
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The boot
// ------------------------------------------------------------------------------------------------------------------------------------

/**
 * The 20-minute tick. In real mode the update check comes first (at most its 10 s deadline): a tab whose tick is the first to see the new build must not run
 * its maintenance once more. Then, whatever the verdict, the maintenance, which the core gates by the store's flag; neither step is awaited.
 */
async function tick(store, fl) {
  if (S.dead) return;
  if (S.updates !== null) {
    await S.updates.check();
    if (S.dead) return;
  }
  S.reminders?.tick();
  dailyTick(store, fl).catch(throwLater);
  store.maintain().catch(throwLater);
}

/**
 * ＋ New, ＋ Event and `N`: the task dialog (for ＋ Event with Event pressed and today's date), or the store's reason as an error toast when it takes
 * no item (there is nothing to view). `N` is New task: there is no key for events.
 */
function openNew(store, kind) {
  if (S.dead || S.list === null) return;
  const reason = storeReason(store.state());
  if (reason !== null) showToast(document, { text: reason, kind: 'error' });
  else if (kind === 'event') S.list.openNew({ kind, today: localDate(Date.now()) });
  else S.list.openNew();
}

async function start() {
  // The leaving guard (v1.3.9, D26): src/boot/classic.js sets this marker right before it sends a browser that chose classic to /v1/. The browsers
  // never run the module after that navigation starts, but that is loading behaviour, not a promise: a page that is leaving touches nothing, not even
  // the adapters (the fallback stays shown).
  if (html.hasAttribute('data-mp-leaving')) {
    setBootStatus('leaving');
    return result('leaving');
  }
  const adapters = createAdapters({ mode });
  S.adapters = adapters;
  let local = adapters.local;

  if (mode === 'preview') {
    const prepared = await startPreview(adapters);
    if (prepared.done !== undefined) return prepared.done; // unsupported, second-tab or failed
    local = prepared.local;
  }
  // The theme shows before the list loads. The mode's own storage: real, or the preview's copy (never the real adapter in preview mode).
  theme.attach(local);

  const store = createStore({ adapters, local, app: version, build });
  S.store = store;
  const fl = createFirstLoad({ app: version, build });
  S.fl = fl;
  await store.load({ backups: fl.backups, migrate: fl.migrate });
  // Left: the handler closed the store and gave the lock up: no render, never `ready`, no writer or timer. Dead: the page is reloading (`onRetire`).
  if (S.left || S.dead) return leave();

  store.on('change', render);
  store.on('state', render);
  render();
  hideFallback();
  setBootStatus('ready');
  if (mode === 'preview') banner.showReset();
  // From here a pick of the theme is stored through the store. "+ New", settings and the menu button answer only from here: "+ New" opens the task
  // dialog (or says why the store can't take a task: nothing to view), Settings opens its dialog.
  theme.connect(store);
  // An import, a restore or a Reset of the themes group (and the Undo of one) writes the themes key or the active key in this tab, which raises no `storage` event here:
  // the engine reads them again at once, so Appearance shows the new themes without a reload. A read only.
  store.on('change', (e) => {
    if (e.what !== KEYS.themes && e.what !== 'activeTheme') return;
    try {
      theme.refresh();
    } catch (error) {
      throwLater(error);
    }
  });
  // The same for `mp.settings` (v1.4.1, item 10): an import, a restore or a Reset of it happens in this tab and raises no `storage` event, so "Show date created"
  // reads the stored value again at once (a read only; the sort and the filter keep their v1.4.0 behaviour). It goes through the control's in-flight guard
  // (`refreshFromStore`), never `refresh()` raw: the store's `change` of the control's own write must not put an earlier pick back (FX11-2).
  // v1.4.3 (item 8): the toolbar Search setting (`S.search`) follows the same hook, through the same in-flight guard.
  store.on('change', (e) => {
    if (e.what !== KEYS.settings) return;
    for (const control of [S.created, S.search]) {
      if (control === null) continue;
      try {
        control.refreshFromStore();
      } catch (error) {
        throwLater(error);
      }
    }
  });
  // `S.particles`, `S.data` and the blob cache `files` are read when Settings opens; they are set in this same synchronous step (below), so no click can reach
  // Settings before it. `defaults` (v1.4.4, item 13) is General's default color and icon: the store and the list's blob cache; nothing is read for it at boot.
  // `build` and `updates` (v1.7.0, item 8) are About's build line, its update line and its Reload (null in preview mode).
  const aboutUpdates = () => (S.updates === null ? null : Object.freeze({ state: S.updates.state, onChange: S.updates.onChange, reload: S.prompt.reload, status: S.prompt.status, onStatus: S.prompt.onStatus, store }));
  const settingsOptions = () => ({
    theme, version, mode, local, particles: S.particles, data: S.data, created: S.created, search: S.search, defaults: { store, files }, build, updates: aboutUpdates(), reminders: S.reminders,
    feedback,
  });
  const settings = () => openSettings(document, settingsOptions());
  /** A notice's "Manage backups", "Storage" and the like: Settings on the Data tab with the focus on the section's heading. */
  const openData = (section) => openSettings(document, { ...settingsOptions(), tab: 'data', focus: section });
  shell.ready({
    onNew: () => openNew(store),
    onNewEvent: () => openNew(store, 'event'),
    onSettings: settings,
    onMore: (anchor, { focus }) => (isMenuOpen(anchor)
      ? closeMenu()
      : openMenu(document, anchor, moreItems(settings), { focus })),
    // v1.4.3: ☑ Select toggles select mode (`S.select`, built with the list below); 🔍 Search opens the search bar with the field focused and remembers the button for Close.
    onSelect: () => { if (S.select !== null && !S.dead) S.select.toggle(); },
    onSearch: (button) => S.list.openSearch('search', button),
    // v1.5.0: the List | Calendar switch (`S.view`, built with the list below).
    onView: (view) => { if (S.view !== null && !S.dead) S.view.set(view); },
  });
  // The list (v1.3.6), in the same synchronous step as `ready`: the blob cache over the store's file store, the sort and type-filter controls over the mode's own
  // `local` (never the real adapter in preview mode), and the list, which builds the search bar and subscribes to the store itself.
  const files = createBlobCache({
    readRecord: (id) => {
      const fileStore = store.fileStore();
      return fileStore === null ? Promise.reject(new Error('files')) : fileStore.get(id);
    },
    raster,
  });
  S.sort = createSortControl({ local });
  S.sort.connect(store);
  S.filter = createFilterControl({ local });
  S.filter.connect(store);
  S.created = createCreatedControl({ local });
  S.created.connect(store);
  // The toolbar Search setting (v1.4.3, item 8): the button shows from here, in the same synchronous step as `ready` (the stored value is read now), and follows the control.
  S.search = createToolbarSearchControl({ local });
  S.search.connect(store);
  shell.setSearchShown(S.search.state().on);
  S.search.onChange((state) => shell.setSearchShown(state.on));
  // The data surfaces (v1.3.8), in the same synchronous step: the storage readout, the io over the store, the page's one exporter (every Export entry runs it),
  // Ctrl+S, the notices, the old-tab question and, in real mode only, the preview copy (its check runs in the background, never before `ready`).
  S.storage = createStorageInfo();
  S.io = createIO({ store, local, app: version, build, storage: S.storage });
  S.exporter = createExporter(document, { io: S.io, store });
  if (mode === 'real') {
    S.copy = createPreviewCopy({ adapters, copyAdapter: createPreviewCopyAdapter(), files: () => store.fileStore(), io: S.io });
    S.copy.status().catch(throwLater); // it never rejects but for a wrong argument of its own
  }
  // The list's clock also wakes what is open on the page and shows the time's effect (the Data tab's events row): `onClock(fn)` registers one, no second timer.
  const clockHooks = new Set();
  const onClockHook = (fn) => {
    clockHooks.add(fn);
    return () => { clockHooks.delete(fn); };
  };
  const clockWake = () => {
    render();
    for (const fn of [...clockHooks]) {
      try {
        fn();
      } catch (err) {
        throwLater(err);
      }
    }
  };
  S.data = Object.freeze({ store, io: S.io, exporter: S.exporter, storage: S.storage, copy: S.copy, onClock: onClockHook });
  wireExportKey(document, window, { onExport: () => S.exporter.run(), live: () => !S.dead });
  // v1.7.1 (item 5): a plain reload of a page a worker serves gives the kept build again, so the notices' Reload goes through the prompt (preview has none).
  const reloadFromNotice = () => {
    if (S.prompt === null) reloadPage();
    else S.prompt.reloadFromNotice();
  };
  S.notices = createNotices(document, { store, io: S.io, exporter: S.exporter, openData, reload: reloadFromNotice });
  S.foreign = watchForeign(document, { store, exporter: S.exporter });
  // The update check and its prompt (v1.7.0), real mode only: the one listener for a verdict, registered before the first check and before Settings can open.
  // No caller of `check()` or `look()` calls the prompt itself.
  if (mode === 'real') {
    S.updates = createUpdates({ build });
    S.worker = createWorker({
      build,
      onOutdated: () => { if (!S.dead) S.prompt.outdated(); },
      onTaken: () => { if (!S.dead) S.prompt.taken(); },
    });
    S.prompt = createUpdatePrompt(document, { updates: S.updates, store, worker: S.worker, reloadPage });
    S.updates.onChange((state) => {
      if (S.dead) return;
      if (state.last.verdict === 'different') S.prompt.outdated();
      S.worker.heard(state.last);
    });
    // The reminders (v1.8.2, item 3), after the update check: a heartbeat asks it first, so an outdated tab sends none.
    S.reminders = createReminders({
      local,
      locks: adapters.locks,
      store,
      updates: S.updates,
      attention: () => document.visibilityState === 'visible' && document.hasFocus(),
      live: () => !S.dead,
    });
    let forgotten = false;
    S.reminders.onChange((state) => {
      if (state.forgotten && !forgotten && !S.dead) {
        const open = () => { if (!S.dead) openSettings(document, { ...settingsOptions(), tab: 'notifications' }); };
        showToast(document, { text: FORGOTTEN_TEXT, kind: 'error', action: { label: 'Open Settings', run: open }, timeoutMs: ACTION_TOAST_MS });
      }
      forgotten = state.forgotten;
    });
  }
  S.list = createList(document, {
    store,
    files,
    sort: S.sort,
    filter: S.filter,
    created: S.created,
    reminders: S.reminders, // v1.8.2: the task dialog's hint and default lead times (null in preview mode)
    // The hold of a checked-off task (v1.4.1, R4): read at each click, so a change of the reduced-motion setting shows at the next one; 0 moves the card at once.
    holdMs: () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : COMPLETE_HOLD_MS),
    raster,
    onExport: () => S.exporter.run(),
    onClock: clockWake,
    // The rail (below) draws at the end of each draw of the list (v1.5.3, item 5); the list's first draw comes before the rail is made.
    onDrawn: () => S.rail?.refresh(),
  });
  // Select mode (v1.4.3, items 11 and 12), over the list: it owns `body.selecting`, the bulk bar and the four bulk actions; Esc leaves it (keyboard.js's guards).
  S.select = createSelectMode(document, { store, list: S.list, shell });
  wireSelectEsc(document, window, {
    onEsc: () => S.select.off(),
    active: () => S.select !== null && S.select.selecting(),
    dragActive,
    menuOpen: () => document.querySelector('.menu[role="menu"]') !== null,
    live: () => !S.dead,
  });
  // The calendar (v1.5.0, items 9 and 10), in the same synchronous step, before the first paint after `ready`: the view's setting control (the stored view is read
  // once, here: it is not in the `mp.settings` hook or `lookAgain`), the month over the list's `openItem`, its refresh on the list's clock (no second timer), and
  // the switch, which shows the stored view and writes only on a press.
  S.viewControl = createViewControl({ local });
  S.viewControl.connect(store);
  // The calendar's Month | Week (v1.5.1, item 6): the twin of the view's control, read once by the month and like it not in the `mp.settings` hook or `lookAgain`.
  S.modeControl = createCalendarModeControl({ local });
  S.modeControl.connect(store);
  // A chip dropped on another day (v1.5.2) goes to the list's `reschedule`, the one path Move to date… takes too.
  S.month = createMonth(document, {
    store,
    openItem: (key, onClosed) => S.list.openItem(key, onClosed),
    control: S.modeControl,
    reschedule: { check: (key) => S.list.rescheduleCheck(key), move: (key, change) => S.list.reschedule(key, change) },
  });
  onClockHook(() => S.month.refresh());
  S.view = createViewSwitch(document, { shell, control: S.viewControl, select: S.select, month: S.month });
  // The rail, and below 1200 px the block above the list (v1.5.3, items 2 and 5), in the same synchronous step: it only reads; a row opens the list's dialog, and a
  // press of a day opens the calendar's week on it (the week first, then the view, so a page in Month never builds the grid).
  S.rail = createRail(document, {
    store,
    openItem: (key, onClosed) => S.list.openItem(key, onClosed),
    openDay: (date) => {
      if (S.dead) return;
      S.month.openWeek(date);
      S.view.set('calendar');
    },
  });
  // `N` (v1.3.7), in the same synchronous step: the page's own guards live in keyboard.js; a menu is open when firstload.js' query finds one.
  wireNewKey(document, window, {
    onNew: () => openNew(store),
    dragActive,
    menuOpen: () => document.querySelector('.menu[role="menu"]') !== null,
    live: () => !S.dead,
  });
  if (html.hasAttribute('data-mp-classic-offline')) showToast(document, { text: CLASSIC_OFFLINE_TEXT, timeoutMs: ACTION_TOAST_MS });
  // The first-load dialogs (real mode only: `firstLoadPlan` row 1 gives preview nothing); it never rejects.
  const firstLoad = runFirstLoad(document, { mode, store, local, version, previewCopy: S.copy });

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

  // The particle background (v1.3.4), after the render and the inline move, in the same synchronous step as `ready` (no await since it).
  // The field and the control read `mp.settings` and classic's particle keys through the mode's own `local` and write only on a user's
  // change in Settings, through the store. A page that never gets ready has no field: its canvas stays hidden.
  const field = createField(document, { canvas: document.getElementById('particles'), colors: theme.current().theme.particles });
  S.particles = createParticleControl({ local, field, theme });
  S.particles.connect(store);

  S.interval = setInterval(() => { tick(store, fl).catch(throwLater); }, PERIOD_MS);
  // One check now, not awaited: a browser may restore a tab from its cache, so a page just opened can be outdated, and About has a last check from the start.
  // The worker's side is started first: it only listens until that check has answered. An `mp-retire` during the load is acted on before both.
  if (S.retired) goBack();
  S.worker?.start();
  S.updates?.check();
  S.reminders?.load();
  // From here on Settings can be built: the form's place is its Feedback tab. A dead page, or another dialog on top, keeps the form's own dialog.
  S.showFeedbackTab = () => {
    if (!S.dead && !otherDialogOnTop()) openSettings(document, { ...settingsOptions(), tab: 'feedback' });
  };

  const tasks = Object.freeze({ state: () => taskDialogState() });
  const copy = S.copy === null ? null : Object.freeze({ status: () => S.copy.status() });
  const updates = S.updates === null ? null : Object.freeze({ state: S.updates.state, worker: () => ({ served: S.worker.served() }) });
  const reminders = S.reminders === null ? null : Object.freeze({ state: S.reminders.state });
  return result('ready', { store, preview, firstLoad, particles: S.particles, list: S.list, tasks, io: S.io, exporter: S.exporter, copy, updates, reminders });
}

async function run() {
  try {
    return await start();
  } catch (err) {
    const end = failed('unexpected', err);
    showFallback();
    window.dispatchEvent(new Event('mp-boot-failed'));
    return end;
  }
}

// ------------------------------------------------------------------------------------------------------------------------------------
// A rollback (v1.7.2)
// ------------------------------------------------------------------------------------------------------------------------------------

/**
 * The page's worker was retired by an older deploy's server; src/boot/classic.js has answered for this page, or does right after this, so the page must
 * reload: through the safe path, or, for a load that has no prompt yet, after RETIRE_WAIT_MS (each step of a load survives a reload, and nothing can be
 * edited yet). The store is marked first, in this step: from here on the page deletes and backs up nothing in the background.
 */
function onRetire() {
  if (mode !== 'real' || S.retired) return;
  S.retired = true;
  S.store?.markOutdated();
  if (S.prompt !== null) goBack();
  else setTimeout(reloadStuck, RETIRE_WAIT_MS);
}

/** The safe path without a press, for a page whose worker is gone. */
function goBack() {
  if (S.dead) return;
  S.worker.gone();
  S.prompt.taken();
}

/** Offline it waits for the connection: the kept copy is gone, and a reload would only bring the browser's error page. */
function reloadStuck() {
  if (S.prompt !== null || S.dead) return;
  if (navigator.onLine === false) window.addEventListener('online', reloadStuck, { once: true });
  else reloadPage();
}

// ------------------------------------------------------------------------------------------------------------------------------------
// The listeners
// ------------------------------------------------------------------------------------------------------------------------------------

// Preview: the copy is written back soon after a change (the writer's timer); leaving the tab flushes it at once, best effort.
// A page that goes to the back/forward cache gives up everything in one synchronous step (a frozen page runs no promise
// continuation) and reloads when it is restored, so it never holds `mp.preview` while nobody can see it.
// Real mode: a page that becomes visible or is restored looks at the stored list again, and re-reads the theme and the particle values
// (a page in the back/forward cache gets no `storage` events, so classic or another tab may have changed them meanwhile; both only read).
function lookAgain({ restored = false } = {}) {
  S.store.resync();
  // v1.7.0: and asks about another build (a phone fires no `focus` when it comes back); the check writes nothing.
  for (const refresh of [() => theme.refresh(), () => S.particles?.refresh(), () => S.sort?.refresh(), () => S.filter?.refresh(), () => S.created?.refresh(), () => S.search?.refresh(), () => S.updates?.look(), () => (restored ? S.reminders?.restored() : undefined), () => S.reminders?.shown()]) {
    try {
      refresh();
    } catch (error) {
      throwLater(error);
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (mode === 'preview') {
    if (document.visibilityState === 'hidden' && S.writer !== null) S.writer.flush();
  } else if (document.visibilityState === 'visible' && !S.dead && S.store !== null) {
    lookAgain();
  } else if (document.visibilityState === 'hidden') S.reminders?.hidden(); // a planned send goes now: a phone may freeze the page
});

window.addEventListener('online', () => S.reminders?.online());

// The focus check (v1.7.0, item 4): at most one request a minute; nothing is written on focus.
window.addEventListener('focus', () => {
  if (!S.dead) S.updates?.look();
});

window.addEventListener('pagehide', (e) => {
  if (mode !== 'preview') return;
  if (S.writer !== null) S.writer.flush(); // its transaction is made in this step when no write is in flight
  if (!e.persisted) return;
  S.dead = true;
  S.left = true;
  if (S.interval !== null) {
    clearInterval(S.interval);
    S.interval = null;
  }
  if (S.writer !== null) S.writer.stop();
  if (S.store !== null) S.store.close().catch(throwLater);
  S.releaseLock();
  closeConnections();
});

window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  if (mode === 'preview') location.reload();
  else if (!S.dead && S.store !== null) lookAgain({ restored: true }); // the reminders don't trust keys that look as they were
});

window.addEventListener('mp-retire', onRetire);

/** The boot, as a promise that never rejects. */
export const boot = run();
window.dispatchEvent(new Event('mp-boot'));
