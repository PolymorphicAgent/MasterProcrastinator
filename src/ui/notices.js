// src/ui/notices.js (v1.3.8, item 14; roadmap sections 4.4, 4.9, 4.11): the page's notices, drawn under the toolbar from `store.state().notices` and
// `store.state().groups`. Text only: every string is put in the page with `textContent` or as an attribute value, and no color is written here
// (the sheet is styles/data.css).
//
//   const notices = createNotices(document, { store, io, exporter, openData, reload, dialogs, toast, save });   notices.dispose()
//
// `#notices` is static markup of index.html (a `<section>` holding a `div[role="status"][aria-live="polite"]`, made here when it is missing), so a new
// notice is announced once. One row (`.notice`) per drawn notice: `p.notice-text`, the buttons, and for the first-load notice its backups as rows with Delete.
// A row is keyed by the notice's id and redrawn only when its words change. The area is never `hidden`: its live region has to be in the accessibility tree
// before the text arrives, so the sheet (data.css) takes the box of an empty area instead (v2.0.0). A removed row that held the focus hands it to the first
// notice's first button, else to the list (the calendar's title in that view). The words are `data-model.js`'s
// (`noticeView`, `groupNoticeView`, ...), from store data only: never a stored value. `foreign-unsaved` is not drawn (the old-tab question is its surface).
//
// The buttons: Export and Export now run the page's one exporter; Export raw data saves `store.rawExport()` (its `text` through `save(doc, text, name)`, by
// default `download.js`' `saveText`); Restore a backup, Import and replace, Manage backups and Storage call `openData('backups' | 'import' | 'storage')`;
// Reload calls `reload()`; Open the classic version is an `a.ghost-btn.small` whose `href` is the literal `'v1/'` (the data rule's one exception); Restore
// (the one-click restore of a `foreign` notice) is `io.previewRestore(backupId)` then `io.applyRestore(plan, { tasks only })` with an Undo toast; Reset this
// group to defaults asks, then `store.resetGroup(key)`; Dismiss is `store.dismissNotice(id)`; a first-load backup's Delete asks, then `store.deleteBackup(id)`,
// and the row then says "Reload to try again." with Reload. `dialogs` (`{ openDialog, confirmDialog }`), `toast` and `save` are the test seams of v1.3.7's L5.
//
// It writes only through the store's and io's own functions (never `setItem` or `mutateTasks`), reads nothing from storage, calls no browser dialog and
// logs nothing. One button action runs at a time (the others ignore clicks until it settles). A TypeError names the function and the field; one out of a
// promise is thrown again from a timer, so the console guard sees it.

import { KEYS } from '../core/schema.js';
import {
  DATA_WORDS, deleteBackupOutcome, groupNoticeView, noticeView, refusalText, resetOutcome, resetQuestion, restoreLabel, restoreOutcome, undoOutcome,
} from './data-model.js';
import { confirmDialog as defaultConfirm, openDialog as defaultOpen } from './dialogs.js';
import { saveText } from './download.js';
import { WORDS } from './list-model.js';
import { showToast } from './toasts.js';

const fail = (what) => new TypeError(`createNotices: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isFn = (v) => typeof v === 'function';
const throwLater = (error) => setTimeout(() => { throw error; }, 0);

const GROUP_ORDER = Object.freeze([KEYS.themes, KEYS.settings, KEYS.tiles]);
/** The Data sections a notice action can open. */
const DATA_ACTIONS = Object.freeze({ backups: 'backups', import: 'import', storage: 'storage' });
const DANGER_KINDS = Object.freeze(['write-failed']);
const TASKS_ONLY = Object.freeze({ themes: false, tiles: false, settings: false });

/** The row of a notice: `{ id, signature, text, actions, danger, group, backups }`. `backups` is the first-load notice's list. */
function descriptorOf(notice, state, deleted) {
  const view = noticeView(notice, state);
  if (view === null) return null;
  let backups = null;
  if (notice.kind === 'read-only' && notice.why === 'first-load' && isObj(notice.notice)) {
    const hook = notice.notice;
    const list = Array.isArray(hook.backups) ? hook.backups.filter((b) => isObj(b) && typeof b.id === 'string' && b.id.startsWith('b_')) : [];
    backups = Object.freeze({
      complete: hook.complete !== false,
      rows: list.filter((b) => !deleted.has(b.id)).map((b) => Object.freeze({ id: b.id, kind: b.kind, createdAt: b.createdAt })),
      reload: deleted.size > 0,
    });
  }
  const danger = DANGER_KINDS.includes(notice.kind);
  const sig = JSON.stringify([view.text, view.actions.map((a) => [a.id, a.label]), danger, backups]);
  return { id: notice.id, signature: sig, text: view.text, actions: view.actions, danger, group: null, backups, notice };
}

function groupDescriptor(key) {
  const view = groupNoticeView(key);
  if (view === null) return null;
  return {
    id: `group:${key}`, signature: JSON.stringify([view.text, view.actions.map((a) => [a.id, a.label])]), text: view.text, actions: view.actions, danger: false, group: key, backups: null, notice: null,
  };
}

export function createNotices(doc, options) {
  if (!isObj(doc) || !isFn(doc.createElement) || !isFn(doc.getElementById)) throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const {
    store, io, exporter, openData, reload, dialogs = { openDialog: defaultOpen, confirmDialog: defaultConfirm }, toast = showToast, save = saveText,
  } = options;
  if (!isObj(store) || !['state', 'on', 'dismissNotice', 'resetGroup', 'deleteBackup', 'rawExport'].every((n) => isFn(store[n]))) throw fail('store must be a store');
  if (!isObj(io) || !['previewRestore', 'applyRestore', 'undo'].every((n) => isFn(io[n]))) throw fail('io must be an io');
  if (!isObj(exporter) || !isFn(exporter.run)) throw fail('exporter must be an exporter');
  if (!isFn(openData)) throw fail('openData must be a function');
  if (!isFn(reload)) throw fail('reload must be a function');
  if (!isObj(dialogs) || !isFn(dialogs.openDialog) || !isFn(dialogs.confirmDialog)) throw fail('dialogs must have openDialog and confirmDialog');
  if (!isFn(toast)) throw fail('toast must be a function');
  if (!isFn(save)) throw fail('save must be a function');
  const root = doc.getElementById('notices');
  if (!isObj(root)) throw fail('the page has no #notices');

  const make = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className !== undefined && className !== '') node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const say = (text, kind = 'info', action) => toast(doc, action === undefined ? { text, kind } : { text, kind, action });

  let live = [...root.children].find((c) => c.getAttribute('role') === 'status') ?? null;
  if (live === null) {
    live = make('div', 'notices-live');
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    root.append(live);
  }

  let disposed = false;
  let working = false;
  /** The first-load backups deleted in this page: their rows go and the notice says "Reload to try again.". */
  const deleted = new Set();
  /** id -> { row, signature, buttons } */
  const rows = new Map();

  function setBusy(on) {
    working = on;
    for (const entry of rows.values()) {
      for (const b of entry.buttons) {
        if (on) b.setAttribute('aria-disabled', 'true');
        else b.removeAttribute('aria-disabled');
      }
    }
  }

  /** A button whose click runs `fn` once at a time; a click while an action runs is ignored. It is added to `sink` (the row's buttons). */
  function button(sink, label, fn, className = 'ghost-btn small') {
    const b = make('button', className, label);
    sink.push(b);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (working || disposed) return;
      setBusy(true);
      let out;
      try {
        out = fn();
      } catch (error) {
        setBusy(false);
        throwLater(error);
        return;
      }
      Promise.resolve(out).then(undefined, throwLater).then(() => {
        if (!disposed) setBusy(false);
        else working = false;
      });
    });
    return b;
  }

  async function exportRaw() {
    let raw;
    try {
      raw = store.rawExport();
    } catch (error) {
      throwLater(error);
      say(DATA_WORDS.unchanged, 'error');
      return;
    }
    if (raw === null || !isObj(raw)) {
      say(DATA_WORDS.rawNothing, 'info');
      return;
    }
    try {
      save(doc, raw.text, raw.name);
    } catch (error) {
      throwLater(error);
      say(DATA_WORDS.unchanged, 'error');
    }
  }

  async function undoRun(record) {
    try {
      const out = undoOutcome(await io.undo(record), record.kind);
      say(out.text, out.kind);
    } catch (error) {
      throwLater(error);
    }
  }

  /** The one-click restore of a `foreign` notice: the tasks of the backup only, then an Undo toast. */
  async function restoreForeign(notice) {
    let prev;
    try {
      prev = await io.previewRestore(notice.backupId);
    } catch (error) {
      throwLater(error);
      say(DATA_WORDS.unchanged, 'error');
      return;
    }
    if (prev.status !== 'ok') {
      say(refusalText(prev, 'restore'), 'error');
      return;
    }
    let res;
    try {
      res = await io.applyRestore(prev.plan, { ...TASKS_ONLY });
    } catch (error) {
      throwLater(error);
      say(DATA_WORDS.unchanged, 'error');
      return;
    }
    if (res.status === 'written') {
      store.dismissNotice(notice.id);
      const record = isObj(res.undo) ? res.undo : null;
      say(DATA_WORDS.putBackDone, 'info', record === null ? undefined : { label: WORDS.undo, run: () => undoRun(record), undo: true });
      return;
    }
    if (res.status === 'noop') {
      store.dismissNotice(notice.id);
      say(DATA_WORDS.putBackNone, 'info');
      return;
    }
    if (res.status === 'refused' && (res.reason === 'stale-plan' || res.reason === 'changed')) {
      // the dialogs' sentence says "the numbers are new": this one-click path has no numbers on screen
      say(DATA_WORDS.putBackChanged, 'error');
      return;
    }
    const label = isObj(prev.preview) && isObj(prev.preview.backup) ? restoreLabel(prev.preview.backup) : undefined;
    const out = restoreOutcome(res, label);
    say(out.text, out.kind);
  }

  async function resetGroup(key) {
    const q = resetQuestion(key);
    if (q === null) return;
    let yes;
    try {
      yes = await dialogs.confirmDialog(doc, { title: q.title, text: q.text, confirmLabel: q.confirmLabel, cancelLabel: DATA_WORDS.cancel, danger: true });
    } catch (error) {
      throwLater(error);
      return;
    }
    if (yes !== true || disposed) return;
    let res;
    try {
      res = await store.resetGroup(key);
    } catch (error) {
      throwLater(error);
      say(DATA_WORDS.unchanged, 'error');
      return;
    }
    const out = resetOutcome(res, key);
    say(out.text, out.kind);
  }

  async function deleteFirstLoadBackup(rec) {
    const text = `${restoreLabel(rec)}. Its files are kept for 24 hours, then removed if nothing else uses them.${rec.kind === 'pre2' ? ` ${DATA_WORDS.deleteBackupPre2}` : ''}`;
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
    say(out.text, out.kind);
    if (res.status === 'deleted' || res.status === 'missing') {
      deleted.add(rec.id);
      draw();
    }
  }

  /** What a notice action id does. Returns what the click handler awaits (or undefined). */
  function run(d, id) {
    switch (id) {
      case 'export':
      case 'export-now':
        return exporter.run();
      case 'export-raw':
        return exportRaw();
      case 'backups':
      case 'import':
      case 'storage':
        return openData(DATA_ACTIONS[id]);
      case 'reload':
        return reload();
      case 'restore-foreign':
        return restoreForeign(d.notice);
      case 'reset-group':
        return resetGroup(d.group);
      case 'dismiss':
        return store.dismissNotice(d.id);
      default:
        return undefined;
    }
  }

  function backupsBlock(d, sink) {
    const box = make('div', 'notice-backups');
    const b = d.backups;
    if (!b.complete) box.append(make('p', 'notice-note', DATA_WORDS.backupsUnlistedPlain));
    else if (b.rows.length > 0) box.append(make('p', 'notice-note', DATA_WORDS.firstLoadBackups));
    if (b.rows.length > 0) {
      const ul = make('ul', 'notice-backup-list');
      for (const rec of b.rows) {
        const li = make('li', 'notice-backup');
        li.append(make('span', 'notice-backup-label', restoreLabel(rec)));
        li.append(button(sink, DATA_WORDS.actions.delete, () => deleteFirstLoadBackup(rec), 'ghost-btn small danger-btn'));
        ul.append(li);
      }
      box.append(ul);
    }
    if (b.reload) {
      box.append(make('p', 'notice-note', DATA_WORDS.reloadToTry));
      box.append(button(sink, DATA_WORDS.actions.reload, () => reload()));
    }
    return box;
  }

  function build(d) {
    const row = make('div', d.danger ? 'notice danger' : 'notice');
    row.setAttribute('data-notice', d.id);
    row.append(make('p', 'notice-text', d.text));
    const entry = { row, signature: d.signature, buttons: [] };
    const sink = entry.buttons;
    if (d.backups !== null) row.append(backupsBlock(d, sink));
    if (d.actions.length > 0) {
      const bar = make('div', 'notice-actions');
      for (const a of d.actions) {
        if (a.id === 'classic') {
          const link = make('a', 'ghost-btn small', a.label);
          link.href = 'v1/';
          bar.append(link);
        } else {
          bar.append(button(sink, a.label, () => run(d, a.id)));
        }
      }
      row.append(bar);
    }
    return entry;
  }

  function descriptors() {
    const state = store.state();
    const out = [];
    const seen = new Set();
    for (const notice of Array.isArray(state.notices) ? state.notices : []) {
      if (!isObj(notice) || typeof notice.id !== 'string' || seen.has(notice.id)) continue;
      const d = descriptorOf(notice, state, deleted);
      if (d === null) continue;
      seen.add(notice.id);
      out.push(d);
    }
    const groups = isObj(state.groups) ? state.groups : {};
    for (const key of GROUP_ORDER) {
      if (groups[key] !== 'malformed') continue;
      const d = groupDescriptor(key);
      if (d !== null) out.push(d);
    }
    return out;
  }

  function draw() {
    if (disposed) return;
    const wanted = descriptors();
    const ids = new Set(wanted.map((d) => d.id));
    let lostFocus = false;
    for (const [id, entry] of [...rows]) {
      if (ids.has(id)) continue;
      if (typeof entry.row.contains === 'function' && entry.row.contains(doc.activeElement)) lostFocus = true;
      entry.row.remove();
      rows.delete(id);
    }
    const order = [];
    for (const d of wanted) {
      let entry = rows.get(d.id);
      if (entry === undefined || entry.signature !== d.signature) {
        const had = entry !== undefined && typeof entry.row.contains === 'function' && entry.row.contains(doc.activeElement);
        const fresh = build(d);
        if (entry !== undefined) {
          entry.row.remove();
          if (had) lostFocus = true;
        }
        rows.set(d.id, fresh);
        entry = fresh;
        if (working) for (const b of fresh.buttons) b.setAttribute('aria-disabled', 'true');
      }
      order.push(entry.row);
    }
    const now = [...live.children];
    let at = 0;
    while (at < order.length && now[at] === order[at]) at += 1;
    for (let i = at; i < order.length; i += 1) live.append(order[i]);
    if (lostFocus) {
      const first = order.length > 0 ? rows.get(wanted[0].id).buttons[0] : undefined;
      if (first !== undefined) first.focus();
      else pageFocus();
    }
  }

  /** Where the focus goes when no notice button is left to take it: the list, or the calendar's title (update-prompt.js' rule). */
  function pageFocus() {
    const calendar = doc.getElementById('app')?.getAttribute('data-view') === 'calendar';
    doc.getElementById(calendar ? 'cal-title' : 'list')?.focus({ preventScroll: true });
  }

  const off = store.on('state', draw);
  draw();

  return Object.freeze({
    dispose() {
      if (disposed) return;
      disposed = true;
      off();
    },
  });
}
