// Settings > Data (roadmap section 7 v1.3.8; the brief's items 13, 15, 17, 18 and 19's row): F3's Data panel grown by the roadmap. Text only: every string is put in
// the page with `textContent` or as an attribute value, and no color is written here (the sheet is styles/data.css; this file adds no rule).
//
//   const data = buildData(document, { store, io, exporter, storage, copy, mode, dialogs, toast, save, onClock });   data.element, data.dispose()
//   askDeleteCopy(document, dialogs)   the copy question (a promise of true only for Delete), shared with Welcome's "Delete it now"
//
// `onClock` (v1.4.0, optional): `onClock(fn)` registers `fn` for the list's clock and returns its unsubscribe; the page calls it when an event ends or the day changes, so the
// events row and its Clear button follow the clock (no second timer here, FX10-3).
// `store`, `io`, `exporter` (the page's single-flight export), `storage` (`createStorageInfo()`) and `copy` (the preview copy of core/previewcopy.js, `null` in
// preview mode) are the page's; `dialogs` (`{ openDialog, confirmDialog }`), `toast` and `save` are the test seams of v1.3.7's L5 (the page passes none).
//
// Sections, each an `h3.sec-title` (`tabindex="-1"`, so a deep link can focus it) with `.kv` rows: Storage (`#data-storage`: the usage readout with a meter,
// the persistent-storage state with Request, always the Safari line), Export (`#data-export`: Export all tasks, the Include attachments switch), Import
// (`#data-import`), Completed tasks (`#data-completed`: the count, Clear completed; v1.4.0: a second row, the past and dismissed events, Clear past & dismissed events), Backups (`#data-backups`: the list, lazy counts, Restore, Export, Delete),
// Stored files (`#data-files`, v1.7.3, real mode: the files that wait for deferred deletion; Find unused files, then, a day later, Delete unused files) and
// Preview copy (`#data-copy`, real mode, only while the copy is present). A control that can't work now is disabled with its reason (`aria-disabled`, the reason as
// `title` and as a hidden `aria-describedby` text, clicks ignored, never the `disabled` attribute, so the focus stays).
//
// What writes: the switch, through `store.mutateKey` (only on a change); Clear completed, through `store.clearCompleted` (targets built at the click from the
// fresh views, leaving out a repeated id and an id-less twin: Undo could not put them back); Clear past & dismissed events, through `store.clearPastEvents`
// (the same rule, built at the click from the fresh views and `Date.now()` with `isPastEvent`; the store checks again in its lock); Delete a backup, through `store.deleteBackup`; the import and the
// restore, through import.js; the copy's deletion, through `copy.remove()` after the copy question; the look for unused files and the press, through
// `store.findUnusedFiles` and `store.deleteUnusedFiles` (after its question; the screen itself reads only `store.cleanupInfo()`). It reads the store's state, never a stored value but the
// settings group's `includeAttachments`. Nothing here calls `setItem`, `mutateTasks` or a browser dialog, and nothing logs. A TypeError names the function and the
// field; a TypeError out of a promise is rethrown from a timer, so the console guard sees it. One action runs at a time (`working`): a click while another runs is
// ignored.

import { KEYS, isPastEvent, patchSettings, readVerdict, settingsView } from '../../core/schema.js';
import { exportFileName } from '../../core/io.js';
import { undoRemoval } from '../../core/undo.js';
import {
  DATA_WORDS, backupAria, backupCountText, backupLabel, backupMadeBy, backupWhen, cleanupDeleteOutcome, cleanupFindOutcome, cleanupQuestion, cleanupStopText,
  completedRow, copyDeleteOutcome, copyExportOutcome, copyRow, deleteBackupOutcome, eventsRow, exportGaps, exported, persistRequestText, persistedText, refusalText,
  restoreLabel, storageUsage, unusedRow, waitingRow,
} from '../data-model.js';
import { confirmDialog as defaultConfirm, openDialog as defaultOpen } from '../dialogs.js';
import { saveFile } from '../download.js';
import { pickAndImport, startRestore } from '../import.js';
import { WORDS, readOnlyText, repeatReasons, resultText, storeReason } from '../list-model.js';
import { sizeOf } from '../task-model.js';
import { showToast } from '../toasts.js';

export const SECTION_TITLES = Object.freeze({
  storage: 'Storage', export: 'Export', import: 'Import', completed: 'Completed tasks', backups: 'Backups', files: 'Stored files', copy: DATA_WORDS.copyTitle,
});

const fail = (what) => new TypeError(`buildData: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isFn = (v) => typeof v === 'function';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

let counter = 0;

/** The copy question (item 19), shared by the Data row and Welcome's "Delete it now": true only for the confirm button. */
export function askDeleteCopy(doc, dialogs = { confirmDialog: defaultConfirm }) {
  return dialogs.confirmDialog(doc, {
    title: DATA_WORDS.copyQuestionTitle,
    text: DATA_WORDS.copyQuestionText,
    confirmLabel: DATA_WORDS.copyQuestionConfirm,
    cancelLabel: DATA_WORDS.cancel,
    danger: true,
  });
}

/** The phase of a store that can't be used yet (or any more): reload. */
const phaseReason = (st) => (st.phase === 'closed' || st.phase === 'new' || st.phase === 'loading' ? WORDS.reload : null);

export function buildData(doc, options) {
  if (!isObj(doc) || !isFn(doc.createElement)) throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const {
    store, io, exporter, storage, copy, mode, dialogs = { openDialog: defaultOpen, confirmDialog: defaultConfirm }, toast = showToast, save = saveFile, onClock,
  } = options;
  if (!isObj(store) || !['state', 'tasks', 'group', 'on', 'mutateKey', 'clearCompleted', 'clearPastEvents', 'listBackups', 'deleteBackup'].every((n) => isFn(store[n]))) {
    throw fail('store must be a store');
  }
  if (!isObj(io) || !['backupSummary', 'exportBackup'].every((n) => isFn(io[n]))) throw fail('io must be an io');
  if (!isObj(exporter) || !['run', 'running', 'onChange'].every((n) => isFn(exporter[n]))) throw fail('exporter must be an exporter');
  if (!isObj(storage) || !['estimate', 'persisted', 'persist'].every((n) => isFn(storage[n]))) throw fail('storage must be a storage readout');
  if (copy !== null && (!isObj(copy) || !['status', 'remove', 'exportCopy'].every((n) => isFn(copy[n])))) throw fail('copy must be a preview copy or null');
  if (mode !== 'real' && mode !== 'preview') throw fail('mode must be real or preview');
  if (mode === 'real' && !['cleanupInfo', 'findUnusedFiles', 'deleteUnusedFiles'].every((n) => isFn(store[n]))) throw fail('store must be a store');
  if (!isObj(dialogs) || !isFn(dialogs.openDialog) || !isFn(dialogs.confirmDialog)) throw fail('dialogs must have openDialog and confirmDialog');
  if (!isFn(toast)) throw fail('toast must be a function');
  if (!isFn(save)) throw fail('save must be a function');
  if (onClock !== undefined && !isFn(onClock)) throw fail('onClock must be a function');

  const make = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className !== undefined && className !== '') node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const say = (text, kind = 'info', action) => toast(doc, action === undefined ? { text, kind } : { text, kind, action });

  let disposed = false;
  let working = false; // a Clear completed, a backup's export, restore preview or delete, a look for unused files, its press or a persistent-storage request is running
  const gates = []; // every gated control: { el, why, reason: () => string | null }

  /** A control that can be disabled with a reason (menus.js' rule); `reason()` is asked at every sync. */
  function gated(el, reason) {
    counter += 1;
    const why = make('span');
    why.hidden = true;
    why.id = `mp-data-why-${counter}`;
    const g = { el, why, reason };
    gates.push(g);
    return g;
  }
  function paintGate(g) {
    const r = g.reason();
    if (r === null) {
      g.el.removeAttribute('aria-disabled');
      g.el.removeAttribute('title');
      g.why.textContent = '';
      g.el.removeAttribute('aria-describedby');
    } else {
      g.el.setAttribute('aria-disabled', 'true');
      g.el.setAttribute('title', r);
      g.why.textContent = r;
      g.el.setAttribute('aria-describedby', g.why.id);
    }
  }
  const isOff = (el) => el.getAttribute('aria-disabled') === 'true';
  /** A button whose click runs `fn` unless it is disabled with a reason. */
  function button(className, text, reason, fn) {
    const el = make('button', className, text);
    el.type = 'button';
    const g = gated(el, reason);
    el.addEventListener('click', () => {
      if (isOff(el)) return;
      fn();
    });
    return { el, why: g.why, g };
  }
  const section = (key) => {
    const title = make('h3', 'sec-title', SECTION_TITLES[key]);
    title.id = `data-${key}`;
    title.tabIndex = -1;
    return title;
  };
  const kv = (...cells) => {
    const row = make('div', 'kv');
    row.append(...cells);
    return row;
  };

  const element = make('div', 'data-panel');
  const unsubscribers = [];

  // ---------- reasons ----------

  const files = () => store.state().files;
  const filesReason = () => (files() === 'available' ? null : DATA_WORDS.filesDown);
  const readOnlyWhy = (which) => {
    const st = store.state();
    return st.readOnly !== null && st.readOnly !== undefined && which.includes(st.readOnly) ? readOnlyText(st.readOnly) : null;
  };
  const firstOf = (...reasons) => reasons.find((r) => r !== null) ?? null;
  const phaseNow = () => phaseReason(store.state());

  // ---------- Storage (item 15) ----------

  const storageTitle = section('storage');
  const usageText = make('span');
  const usageRow = kv(usageText);
  usageRow.hidden = true;
  const meterFill = make('i');
  const meter = make('div', 'meter');
  meter.setAttribute('aria-hidden', 'true');
  meter.append(meterFill);
  meter.hidden = true;
  const persistText = make('span');
  persistText.tabIndex = -1; // takes the focus when the Request button hides with its answer
  const persistLive = make('span', 'persist-live'); // the answer of a Request, announced politely: it exists from the start, so a change is read
  persistLive.setAttribute('role', 'status');
  persistLive.setAttribute('aria-live', 'polite');
  const request = button('ghost-btn small', DATA_WORDS.persistRequest, () => null, () => requestPersist());
  const persistCell = make('span');
  persistCell.append(request.el, request.why);
  persistCell.hidden = true;
  const persistRow = kv(persistText, persistCell, persistLive);
  persistRow.hidden = true;
  const persistNote = make('p', 'hint-line');
  persistNote.hidden = true;
  const safari = make('p', 'hint-line', DATA_WORDS.safariLine);
  element.append(storageTitle, usageRow, meter, persistRow, persistNote, safari);

  function paintUsage(est) {
    usageText.textContent = storageUsage(est);
    usageRow.hidden = false;
    if (est.status === 'ok' && est.quota > 0) {
      const pct = Math.min(100, Math.max(est.usage > 0 ? 1 : 0, (est.usage / est.quota) * 100));
      meterFill.style.setProperty('width', `${pct}%`);
      meter.hidden = false;
    } else {
      meter.hidden = true;
    }
  }
  function paintPersisted(result) {
    const t = persistedText(result);
    persistText.textContent = t.text;
    persistCell.hidden = !t.canRequest;
    persistRow.hidden = false;
  }
  async function requestPersist() {
    if (working) return;
    working = true;
    syncGates();
    let res;
    try {
      res = await storage.persist();
    } catch (error) {
      throwLater(error);
      res = { status: 'unavailable', cause: 'error' };
    }
    working = false;
    if (disposed) return;
    const t = persistRequestText(res);
    const hadFocus = persistCell.contains(doc.activeElement);
    if (t.granted) {
      persistText.textContent = DATA_WORDS.persistedGranted;
      persistCell.hidden = true;
      persistNote.hidden = true;
    } else {
      persistNote.textContent = t.text;
      persistNote.hidden = false;
      persistCell.hidden = !t.canRequest;
      if (!t.canRequest) persistText.textContent = t.text;
    }
    // the button that had the focus is hidden: the focus stays in the row, and the answer is said once
    if (hadFocus && persistCell.hidden) persistText.focus();
    persistLive.textContent = t.granted ? DATA_WORDS.persistedGranted : t.text;
    syncGates();
  }
  storage.estimate().then((est) => { if (!disposed) paintUsage(est); }, (error) => throwLater(error));
  storage.persisted().then((res) => { if (!disposed) paintPersisted(res); }, (error) => throwLater(error));

  // ---------- Export (item 13) ----------

  const exportTitle = section('export');
  const exportReason = () => {
    if (exporter.running()) return DATA_WORDS.exportRunning;
    const st = store.state();
    const phase = phaseReason(st);
    if (phase !== null) return phase;
    if (st.readOnly === 'unreadable' && store.tasks().raw === null) return DATA_WORDS.exportUnreadableReason;
    return null;
  };
  const exportBtn = button('', '', exportReason, () => { exporter.run(); });
  const exportLabel = make('span', 'btn-text');
  const exportName = make('small', 'file-name');
  exportBtn.el.append(exportLabel, exportName);
  const exportCell = make('span');
  exportCell.append(exportBtn.el, exportBtn.why);
  const exportRow = kv(make('span', undefined, DATA_WORDS.export), exportCell);

  const attachInput = make('input');
  attachInput.type = 'checkbox';
  attachInput.id = `mp-data-attach-${++counter}`;
  attachInput.setAttribute('role', 'switch');
  attachInput.setAttribute('aria-labelledby', `${attachInput.id}-label`);
  const attachName = make('b', undefined, DATA_WORDS.includeAttachments);
  attachName.id = `${attachInput.id}-label`;
  const attachText = make('span');
  attachText.append(attachName);
  const attachLabel = make('label', 'switch');
  attachLabel.append(attachText, attachInput);
  const attachGate = gated(attachInput, () => {
    if (store.state().groups[KEYS.settings] === 'malformed' || store.group(KEYS.settings).state === 'malformed') return DATA_WORDS.includeAttachmentsMalformed;
    return storeReason(store.state()) === null ? null : DATA_WORDS.includeAttachmentsReadOnly;
  });
  attachLabel.append(attachGate.why);
  element.append(exportTitle, exportRow, attachLabel);

  /** Whether the stored setting says attachments are in exports (on when absent or unreadable: the default). */
  function storedAttachments() {
    try {
      const g = store.group(KEYS.settings);
      if (g.state === 'malformed') return true;
      const verdict = readVerdict(KEYS.settings, g.raw);
      return verdict.state === 'unreadable' ? true : settingsView(verdict.value).includeAttachments;
    } catch {
      return true;
    }
  }
  function paintExport() {
    const running = exporter.running();
    exportLabel.textContent = running ? DATA_WORDS.exporting : DATA_WORDS.exportAll;
    exportName.textContent = exportFileName(Date.now());
  }
  attachInput.addEventListener('click', (e) => {
    if (isOff(attachInput)) e.preventDefault(); // a gated switch does not toggle
  });
  attachInput.addEventListener('change', async () => {
    if (isOff(attachInput)) {
      attachInput.checked = storedAttachments();
      return;
    }
    const want = attachInput.checked;
    let res;
    try {
      res = await store.mutateKey(KEYS.settings, (value) => (settingsView(value).includeAttachments === want ? null : patchSettings(value, { includeAttachments: want })), { name: 'attachments' });
    } catch (error) {
      throwLater(error);
      res = { status: 'failed', cause: 'unavailable' };
    }
    if (disposed) return;
    if (res.status !== 'written' && res.status !== 'noop') {
      const text = res.status === 'refused' && res.reason === 'malformed' ? DATA_WORDS.includeAttachmentsMalformed : refusalText(res);
      say(text, 'error');
    }
    attachInput.checked = storedAttachments();
    syncGates();
  });

  // ---------- Import (item 16) ----------

  const importTitle = section('import');
  const picker = pickAndImport(doc, { io, exporter, onDone: () => { refreshBackups(); refreshFiles(); }, dialogs, toast, save });
  const importBtn = button('', DATA_WORDS.importFile, () => firstOf(phaseNow(), readOnlyWhy(['first-load', 'schema-newer']), filesReason()), () => picker.open());
  const importCell = make('span');
  importCell.append(importBtn.el, importBtn.why);
  const importRow = kv(make('span', undefined, SECTION_TITLES.import), importCell);
  element.append(importTitle, importRow);

  // ---------- Completed tasks (item 17) ----------

  const completedTitle = section('completed');
  const completedText = make('span', 'completed-text');
  const clearReasonOf = () => {
    const base = storeReason(store.state());
    if (base !== null) return base;
    return completedNow().targets.length === 0 ? DATA_WORDS.nothingToClear : null;
  };
  const clearBtn = button('ghost-btn small danger-btn', DATA_WORDS.clearCompleted, clearReasonOf, () => clearNow());
  const clearCell = make('span');
  clearCell.append(clearBtn.el, clearBtn.why);
  const completedRowEl = kv(completedText, clearCell);
  const eventsText = make('span', 'completed-text');
  const clearEventsReasonOf = () => {
    const base = storeReason(store.state());
    if (base !== null) return base;
    return eventsNow().targets.length === 0 ? DATA_WORDS.nothingToClear : null;
  };
  const clearEventsBtn = button('ghost-btn small danger-btn', DATA_WORDS.clearEvents, clearEventsReasonOf, () => clearEventsNow());
  const clearEventsCell = make('span');
  clearEventsCell.append(clearEventsBtn.el, clearEventsBtn.why);
  const eventsRowEl = kv(eventsText, clearEventsCell);
  element.append(completedTitle, completedRowEl, eventsRowEl);

  /** The completed tasks of the fresh views: the targets Clear completed would take, and the counts of those that stay. */
  function completedNow() {
    const views = store.tasks().views;
    const repeats = repeatReasons(views);
    const targets = [];
    let held = 0;
    let shared = 0;
    views.forEach((view, i) => {
      if (view.clearHeld === true) held += 1;
      else if (view.clearable === true) {
        if (repeats[i] === null) targets.push(typeof view.id === 'string' && view.id !== '' ? view.id : { index: view.index });
        else shared += 1;
      }
    });
    return { targets, held, shared };
  }
  /** The past and dismissed events of the fresh views (`isPastEvent` at `Date.now()`): the targets Clear past & dismissed events would take, and those that stay. */
  function eventsNow() {
    const views = store.tasks().views;
    const repeats = repeatReasons(views);
    const now = Date.now();
    const targets = [];
    let held = 0;
    let shared = 0;
    views.forEach((view, i) => {
      if (!isPastEvent(view, now)) return;
      if (view.holdsInline === true) held += 1;
      else if (repeats[i] === null) targets.push(typeof view.id === 'string' && view.id !== '' ? view.id : { index: view.index });
      else shared += 1;
    });
    return { targets, held, shared };
  }
  function paintRow(node, lines) {
    node.replaceChildren();
    lines.forEach((line, i) => {
      if (i > 0) node.append(make('br'));
      node.append(line);
    });
  }
  function paintCompleted() {
    const c = completedNow();
    paintRow(completedText, completedRow({ count: c.targets.length, held: c.held, shared: c.shared }));
    const e = eventsNow();
    paintRow(eventsText, eventsRow({ count: e.targets.length, held: e.held, shared: e.shared }));
  }
  function clearNow() {
    return clearWith('clear', (opts) => store.clearCompleted(opts), () => completedNow().targets);
  }
  function clearEventsNow() {
    return clearWith('clearEvents', (opts) => store.clearPastEvents(opts), () => eventsNow().targets);
  }
  /** One Clear: `name` is the `resultText` action, `call` the store operation, `targetsOf` the targets built here, at the click, from the fresh views. */
  async function clearWith(name, call, targetsOf) {
    if (working) return;
    working = true;
    syncGates();
    try {
      const targets = targetsOf();
      let res;
      try {
        res = await call({ targets });
      } catch (error) {
        throwLater(error);
        return;
      }
      let t;
      try {
        t = resultText(name, res, '');
      } catch (error) {
        throwLater(error);
        return;
      }
      if (t === null) return;
      const removed = Array.isArray(res.removed) ? res.removed : [];
      const action = t.undo ? { label: WORDS.undo, undo: true, run: () => undoClear(removed) } : undefined;
      say(t.text, t.kind, action);
    } finally {
      working = false;
      if (!disposed) {
        paintCompleted();
        syncGates();
      }
    }
  }
  async function undoClear(removed) {
    try {
      const res = await undoRemoval(store, removed);
      const t = resultText('undoClear', res, '');
      if (t !== null) say(t.text, t.kind);
    } catch (error) {
      throwLater(error);
    }
  }

  // ---------- Backups (item 18) ----------

  const backupsTitle = section('backups');
  const backupsHost = make('div', 'backup-list');
  element.append(backupsTitle, backupsHost);
  let listToken = 0;
  /** A row's buttons by its backup's id (an unreadable record's by its key), in row order: a redraw gives the focus back by them. */
  let rowButtons = new Map();

  const restoreReason = () => firstOf(phaseNow(), readOnlyWhy(['first-load', 'schema-newer']), filesReason());
  const exportBackupReason = () => firstOf(phaseNow(), filesReason());
  const deleteReason = () => firstOf(phaseNow(), readOnlyWhy(['schema-newer']), filesReason());

  function backupRow(rec, countSpan) {
    const row = make('div', 'backup-row');
    const main = make('span', 'backup-main');
    const when = backupWhen(rec.createdAt);
    const meta = make('small', 'backup-meta');
    const parts = [];
    if (when !== '') parts.push(when);
    parts.push(backupMadeBy(rec.app));
    meta.append(parts.join(' · '), ' · ', countSpan);
    if (Number.isFinite(rec.size) && rec.size >= 0) meta.append(` · ${sizeOf(rec.size)}`);
    main.append(make('b', 'backup-label', backupLabel(rec)), meta);
    const actions = make('span', 'backup-actions');
    const restore = button('ghost-btn small', DATA_WORDS.restore, restoreReason, () => restoreBackup(rec));
    restore.el.setAttribute('aria-label', backupAria('Restore', rec));
    const exportIt = button('ghost-btn small', DATA_WORDS.export, exportBackupReason, () => exportBackup(rec));
    exportIt.el.setAttribute('aria-label', backupAria('Export', rec));
    const del = button('ghost-btn small danger-btn', DATA_WORDS.delete, deleteReason, () => deleteBackup(rec));
    del.el.setAttribute('aria-label', backupAria('Delete', rec));
    actions.append(restore.el, restore.why, exportIt.el, exportIt.why, del.el, del.why);
    row.append(main, actions);
    rowButtons.set(rec.id, [restore.el, exportIt.el, del.el]);
    return row;
  }
  function unreadableRow(key) {
    const row = make('div', 'backup-row');
    const main = make('span', 'backup-main');
    main.append(make('b', 'backup-label', DATA_WORDS.unreadableBackup));
    const actions = make('span', 'backup-actions');
    const del = button('ghost-btn small danger-btn', DATA_WORDS.delete, deleteReason, () => deleteBackup({ id: key, kind: null }));
    del.el.setAttribute('aria-label', `${DATA_WORDS.delete} ${DATA_WORDS.unreadableBackup.toLowerCase()}`);
    actions.append(del.el, del.why);
    row.append(main, actions);
    rowButtons.set(key, [del.el]);
    return row;
  }

  async function refreshBackups() {
    if (disposed) return;
    const token = ++listToken;
    let res;
    try {
      res = await store.listBackups();
    } catch (error) {
      throwLater(error);
      res = { complete: false, backups: [], unreadable: [] };
    }
    if (disposed || token !== listToken) return;
    // the controls of the old rows leave the gate list
    for (let i = gates.length - 1; i >= 0; i--) if (gates[i].row === true) gates.splice(i, 1);
    const before = gates.length;
    // v2.0.0: the focused button is about to leave the page: note whose it was, or the focus falls to <body> under the dialog
    const active = doc.activeElement;
    const hadFocus = active !== null && backupsHost.contains(active);
    const held = hadFocus ? [...rowButtons].find(([, buttons]) => buttons.includes(active)) : undefined;
    const heldAt = held === undefined ? -1 : held[1].indexOf(active);
    rowButtons = new Map();
    backupsHost.replaceChildren();
    const backups = Array.isArray(res.backups) ? res.backups : [];
    const unreadable = Array.isArray(res.unreadable) ? res.unreadable : [];
    const rows = [];
    if (res.complete === false) {
      backupsHost.append(make('p', 'hint-line', DATA_WORDS.backupsUnlistedPlain));
    } else if (backups.length === 0 && unreadable.length === 0) {
      backupsHost.append(make('p', 'hint-line', DATA_WORDS.noBackups));
    }
    for (const rec of backups) {
      const countSpan = make('span', 'backup-count', DATA_WORDS.countPending);
      backupsHost.append(backupRow(rec, countSpan));
      rows.push({ rec, countSpan });
    }
    for (const key of unreadable) backupsHost.append(unreadableRow(key));
    for (let i = before; i < gates.length; i++) gates[i].row = true;
    syncGates();
    // the same backup's button, else (that row is gone) the list's heading
    if (hadFocus) (rowButtons.get(held?.[0])?.[heldAt] ?? backupsTitle).focus();
    // the counts, one at a time in list order, until the next listing or `dispose`
    for (const r of rows) {
      if (disposed || token !== listToken) return;
      let summary = null;
      try {
        summary = await io.backupSummary(r.rec.id);
      } catch {
        summary = { status: 'failed' };
      }
      if (disposed || token !== listToken) return;
      r.countSpan.textContent = backupCountText(summary);
    }
  }

  async function exportBackup(rec) {
    if (working) return;
    working = true;
    syncGates();
    try {
      let res;
      try {
        res = await io.exportBackup(rec.id);
      } catch (error) {
        throwLater(error);
        say(refusalText({ status: 'failed', cause: 'unavailable' }, 'export'), 'error');
        return;
      }
      if (res.status === 'ok') {
        save(doc, res.blob, res.name);
        say(exported(res.name));
        const gaps = exportGaps({ unreadable: res.unreadable, skipped: res.skipped });
        if (gaps !== null) dialogs.openDialog(doc, { title: gaps.title, content: [...gaps.paragraphs], actions: [{ label: DATA_WORDS.close, value: 'close', kind: 'primary' }], className: 'mp-gaps' });
      } else {
        say(refusalText(res, 'export'), 'error');
        if (res.status === 'refused' && res.reason === 'missing') refreshBackups();
      }
    } finally {
      working = false;
      if (!disposed) syncGates();
    }
  }

  /** A backup's Restore: one at a time, until its dialog is open (or its preview is refused), so a double click opens one dialog. */
  async function restoreBackup(rec) {
    if (working) return;
    working = true;
    syncGates();
    try {
      await startRestore(doc, { io, exporter, id: rec.id, onDone: () => { refreshBackups(); refreshFiles(); }, dialogs, toast, save });
    } catch (error) {
      throwLater(error);
    } finally {
      working = false;
      if (!disposed) syncGates();
    }
  }

  async function deleteBackup(rec) {
    if (working) return;
    working = true;
    syncGates();
    try {
      const known = rec.kind !== null;
      const label = known ? restoreLabel(rec) : DATA_WORDS.unreadableBackup;
      const text = `${label}. Its files are kept for 24 hours, then removed if nothing else uses them.${rec.kind === 'pre2' ? ` ${DATA_WORDS.deleteBackupPre2}` : ''}`;
      let yes;
      try {
        yes = await dialogs.confirmDialog(doc, { title: DATA_WORDS.deleteBackupTitle, text, confirmLabel: DATA_WORDS.delete, cancelLabel: DATA_WORDS.cancel, danger: true });
      } catch (error) {
        throwLater(error);
        return;
      }
      if (yes !== true || disposed) return;
      let res;
      try {
        res = await store.deleteBackup(rec.id);
      } catch (error) {
        throwLater(error);
        say(refusalText({ status: 'failed', cause: 'unavailable' }, 'delete'), 'error');
        return;
      }
      const out = deleteBackupOutcome(res);
      if (res.status === 'deleted' || res.status === 'missing') {
        say(out.text, out.kind);
        refreshFiles(); // the backup's files may wait for deletion now
        await refreshBackups();
        if (!disposed) backupsTitle.focus();
      } else {
        say(out.text, 'error');
      }
    } finally {
      working = false;
      if (!disposed) syncGates();
    }
  }

  // ---------- Stored files (v1.7.3; real mode only) ----------

  let filesTitle = null;
  let waitingText = null;
  let unusedText = null;
  let findBtn = null;
  let removeBtn = null;
  let filesRows = [];
  let filesInfo = null; // `store.cleanupInfo()`'s last answer
  let filesToken = 0;
  let looking = false;
  let checking = false;
  let noneFound = false; // the last look of this opening found nothing

  /** Why the cleanup can't run now, or null: the store, the file store, an outdated tab, then what the last answer said (no storage read). */
  function stopNow() {
    const st = store.state();
    return storeReason(st) ?? filesReason() ?? (st.outdated === true ? cleanupStopText('outdated') : null)
      ?? cleanupStopText(filesInfo?.reason, { groups: st.groups });
  }
  /** Row 2 at `Date.now()`, from the last answer: its sentence and why its button is off. */
  const unusedNow = () => unusedRow(filesInfo?.found ?? null, { now: Date.now(), stop: stopNow(), noneFound });

  if (mode === 'real') {
    filesTitle = section('files');
    waitingText = make('span');
    waitingText.setAttribute('data-row', 'waiting'); // a marker for the tests: these cells take no rule of their own
    unusedText = make('span');
    unusedText.setAttribute('data-row', 'unused');
    findBtn = button('ghost-btn small', DATA_WORDS.findUnused, () => (looking ? DATA_WORDS.looking : stopNow()), () => lookForUnused());
    removeBtn = button('ghost-btn small danger-btn', DATA_WORDS.deleteUnused, () => (checking ? DATA_WORDS.checking : unusedNow().reason), () => deleteUnused());
    removeBtn.el.hidden = true;
    const cell = make('span');
    cell.append(findBtn.el, findBtn.why, removeBtn.el, removeBtn.why);
    filesRows = [kv(waitingText), kv(unusedText, cell)];
    for (const row of filesRows) row.hidden = true; // until `cleanupInfo` first answers
    element.append(filesTitle, ...filesRows);
  }

  /** Draw both rows from the last answer: no storage read. */
  function paintFiles() {
    if (disposed || filesTitle === null || filesInfo === null) return;
    const { waiting, found } = filesInfo;
    if (found !== null) noneFound = false;
    waitingText.textContent = waitingRow(waiting, Date.now());
    unusedText.textContent = unusedNow().text;
    findBtn.el.textContent = looking ? DATA_WORDS.looking : DATA_WORDS.findUnused;
    removeBtn.el.textContent = checking ? DATA_WORDS.checking : DATA_WORDS.deleteUnused;
    const [shown, hidden] = found === null ? [findBtn.el, removeBtn.el] : [removeBtn.el, findBtn.el];
    const hadFocus = doc.activeElement === hidden;
    shown.hidden = false;
    hidden.hidden = true;
    for (const row of filesRows) row.hidden = false;
    if (hadFocus) filesTitle.focus(); // the pressed button goes away: the focus stays in the section
  }

  /** Ask the store again (it only reads) and draw; an older answer that comes late is dropped. */
  async function refreshFiles() {
    if (disposed || filesTitle === null) return;
    const token = ++filesToken;
    let res;
    try {
      res = await store.cleanupInfo();
    } catch (error) {
      throwLater(error);
      return;
    }
    if (disposed || token !== filesToken) return;
    filesInfo = res;
    paintFiles();
    syncGates();
  }

  async function lookForUnused() {
    if (working) return;
    working = true;
    looking = true;
    paintFiles();
    syncGates();
    try {
      let res;
      try {
        res = await store.findUnusedFiles();
      } catch (error) {
        throwLater(error);
        res = { status: 'failed', cause: 'unavailable' };
      }
      const out = cleanupFindOutcome(res, { groups: store.state().groups });
      say(out.text, out.kind);
      if (disposed) return;
      noneFound = res.status === 'noop';
      await refreshFiles();
    } finally {
      looking = false;
      working = false;
      if (!disposed) {
        paintFiles();
        syncGates();
      }
    }
  }

  async function deleteUnused() {
    if (working) return;
    const found = filesInfo?.found ?? null; // what the row shows: its date goes to the store
    if (found === null) return;
    working = true;
    syncGates();
    try {
      let yes;
      try {
        yes = await dialogs.confirmDialog(doc, { ...cleanupQuestion(found), confirmLabel: DATA_WORDS.delete, cancelLabel: DATA_WORDS.cancel, danger: true });
      } catch (error) {
        throwLater(error);
        return;
      }
      if (yes !== true || disposed) return;
      checking = true;
      paintFiles();
      syncGates();
      let res;
      try {
        res = await store.deleteUnusedFiles(found.scannedAt);
      } catch (error) {
        throwLater(error);
        res = { status: 'failed', cause: 'unavailable' };
      }
      const out = cleanupDeleteOutcome(res, { count: found.count, readyAt: found.readyAt, groups: store.state().groups });
      say(out.text, out.kind);
      if (disposed) return;
      noneFound = false;
      await refreshFiles();
    } finally {
      checking = false;
      working = false;
      if (!disposed) {
        paintFiles();
        syncGates();
      }
    }
  }

  // ---------- Preview copy (item 19; real mode only, only while present) ----------

  let copyTitle = null;
  let copyHost = null;
  let copyText = null;
  if (mode === 'real' && copy !== null) {
    copyTitle = section('copy');
    copyText = make('span', 'copy-text');
    const copyExportBtn = button('ghost-btn small', DATA_WORDS.copyExport, () => null, () => exportCopy());
    const copyDeleteBtn = button('ghost-btn small danger-btn', DATA_WORDS.copyDelete, () => null, () => deleteCopy());
    const cell = make('span');
    cell.append(copyExportBtn.el, copyExportBtn.why, copyDeleteBtn.el, copyDeleteBtn.why);
    copyHost = kv(copyText, cell);
    copyTitle.hidden = true;
    copyHost.hidden = true;
    element.append(copyTitle, copyHost);
    copy.status().then((st) => {
      if (disposed || !isObj(st) || st.state !== 'present') return;
      copyText.textContent = copyRow(st.deleteAfter);
      copyTitle.hidden = false;
      copyHost.hidden = false;
    }, (error) => throwLater(error));
  }
  async function exportCopy() {
    if (working) return;
    working = true;
    syncGates();
    try {
      let res;
      try {
        res = await copy.exportCopy();
      } catch (error) {
        throwLater(error);
        res = { status: 'failed', cause: 'unavailable' };
      }
      if (res.status === 'ok') {
        save(doc, res.blob, res.name);
        say(exported(res.name));
        const gaps = exportGaps({ unreadable: res.unreadable, skipped: res.skipped });
        if (gaps !== null) dialogs.openDialog(doc, { title: gaps.title, content: [...gaps.paragraphs], actions: [{ label: DATA_WORDS.close, value: 'close', kind: 'primary' }], className: 'mp-gaps' });
      } else {
        say(copyExportOutcome(res).text, 'error');
      }
    } finally {
      working = false;
      if (!disposed) syncGates();
    }
  }
  async function deleteCopy() {
    if (working) return;
    working = true;
    syncGates();
    try {
      let yes;
      try {
        yes = await askDeleteCopy(doc, dialogs);
      } catch (error) {
        throwLater(error);
        return;
      }
      if (yes !== true || disposed) return;
      let res;
      try {
        res = await copy.remove();
      } catch (error) {
        throwLater(error);
        res = { status: 'failed', cause: 'unavailable' };
      }
      const out = copyDeleteOutcome(res);
      say(out.text, out.kind);
      if (res.status === 'deleted' && !disposed) {
        copyTitle.hidden = true;
        copyHost.hidden = true;
        backupsTitle.focus();
      }
    } finally {
      working = false;
      if (!disposed) syncGates();
    }
  }

  // ---------- keeping the panel in line ----------

  function syncGates() {
    if (disposed) return;
    for (const g of gates) paintGate(g);
  }
  function syncAll() {
    if (disposed) return;
    paintExport();
    attachInput.checked = storedAttachments();
    paintCompleted();
    paintFiles();
    syncGates();
  }
  syncAll();
  unsubscribers.push(store.on('state', syncAll), store.on('change', syncAll), exporter.onChange(syncAll));
  if (filesTitle !== null) unsubscribers.push(store.on('change', () => { refreshFiles(); }));
  if (onClock !== undefined) unsubscribers.push(onClock(syncAll)); // an event that ends with no write: the rows and gates follow isPastEvent at the new time
  refreshBackups();
  refreshFiles();

  return Object.freeze({
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      listToken += 1;
      filesToken += 1;
      for (const off of unsubscribers) off();
      picker.dispose();
    },
  });
}
