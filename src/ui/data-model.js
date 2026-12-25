// src/ui/data-model.js (v1.3.8, item 7; roadmap sections 4.4, 4.9, 4.10, 4.11, 4.12, 4.13, 5): every sentence of the Data tab, the notices, the import and
// restore dialogs and the old-tab question, and the functions that turn a result of `src/core/` into one. Pure: it imports `task-model.js`' `sizeOf`,
// `list-model.js`' `readOnlyText`, `time.js`, `semver.js` and `schema.js`' `KEYS` only, has no DOM, no storage, no clock, logs nothing and never writes.
// A later version changes a sentence here and in no other place (the owner's pin).
//
//   DATA_WORDS                      every fixed sentence (frozen; a text that holds a number or a name is a function of it)
//   Shown values                    cutName(text), shownApp(app), backupWhen(ms), indexList(at), nameList(names), groupName(key), countOf(n, noun)
//   Words of results                causeText(cause), inlineCauseText(cause), reasonText(reason, detail, action), refusalText(result, action)
//   Backups                         backupLabel(rec), backupWhen(ms), backupMadeBy(app), backupCountText(summary), backupAria(verb, rec)
//   Import and restore              importTitle(name), importSummary(preview), importGroups(preview), importGates(preview, boxes), importOutcome(result),
//                                   restoreSummary(preview), restoreGroups(preview), restoreGates(preview, boxes), restoreOutcome(result, label),
//                                   undoOutcome(result), settingsChange(field, value)
//   Export                          exported(name, { withoutFiles, includeAttachments }), exportGaps({ unreadable, skipped }), exportFailed(cause),
//                                   FILES_QUESTION, DATA_WORDS.exportUnreadable
//   Notices                         noticeView(notice, state), groupNoticeView(key), resetOutcome(result, key), deleteBackupOutcome(result),
//                                   foreignAnswerOutcome(result)
//   Storage                         storageUsage(estimate), persistedText(result), persistRequestText(result)
//   Completed tasks                 completedRow({ count, held, shared }), eventsRow({ count, held, shared }) (v1.4.0)
//   Stored files (v1.7.3)           waitingRow(waiting, now), unusedRow(found, { now, stop, noneFound }), cleanupStopText(reason, detail),
//                                   cleanupQuestion(found), cleanupFindOutcome(result, detail), cleanupDeleteOutcome(result, detail)
//   The preview copy                copyRow(deleteAfter), welcomeCopyText(deleteAfter), copyDeleteOutcome(result), copyExportOutcome(result)
//   The old-tab question            foreignQuestion(pendingForeign)
//
// VALUES FROM A FILE OR A RECORD ARE SHOWN ONLY AFTER A CHECK, never raw: an `app` (a file's or a backup record's) only when `isVersion` and at most 64
// characters, else "an unknown version" (and `prerelease`'s label becomes "Before an update"); a file's `exportedAt` only when `Date.parse` gives a finite
// time `backupWhen` can show, else that clause is left out; a stored date (marker, shadow, `deleteAfter`, `createdAt`) only as a finite ms within `Date`'s range,
// else its clause is left out; the `at` indices and file names show at most 10, then "and <n> more"; each name, and the import dialog title's file name, is
// cut to 80 code points with an ellipsis, and control and bidirectional-override characters are taken out of it. A settings field outside the fixed map is never
// named. An unknown status, reason or cause is never shown and never read as a success: it gets "Nothing was changed." and the generic cause.
//
// The positions of `unreadable-file` are 1-based here (the file's task number as a person counts it); the core's `at` counts from 0.
//
// It must never: hold a stored value in an error (a TypeError names the function and the argument), put a raw status, reason, cause, key or field name in a
// sentence, or use `innerHTML`: every string here is a string; the surfaces put it in the page with `textContent`.

import { KEYS } from '../core/schema.js';
import { isVersion } from '../core/semver.js';
import { formatDate, localDate, localTime } from '../core/time.js';
import { readOnlyText } from './list-model.js';
import { sizeOf } from './task-model.js';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const isStr = (v) => typeof v === 'string';

export const NAME_MAX = 80;
export const LIST_MAX = 10;
const VERSION_MAX = 64;

// ---------- small shown values ----------

/** A count as shown: a safe non-negative integer with thousands separators, else 0. */
function num(n) {
  const v = typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** `1 task`, `n tasks`: `noun` is the regular singular (a count that is not a safe non-negative integer is 0). */
export function countOf(n, noun) {
  if (!isStr(noun) || noun === '') throw fail('countOf', 'noun must be a non-empty string');
  const v = typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  return `${num(v)} ${noun}${v === 1 ? '' : 's'}`;
}

const isCount = (n) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0;

// control characters, and the bidirectional marks and overrides that could make a name read as another one
// eslint-disable-next-line no-control-regex
const HIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/gu;

/** `text` for display: not a string is `''`; control and bidirectional-override characters out; at most 80 code points, then an ellipsis. */
export function cutName(text) {
  if (!isStr(text)) return '';
  // only the first 4 * NAME_MAX UTF-16 units can matter (a hostile 1 MB name is never walked whole)
  const head = text.length > NAME_MAX * 4 ? text.slice(0, NAME_MAX * 4) : text;
  const clean = head.replace(HIDDEN_CHARS, '');
  let out = '';
  let n = 0;
  for (const ch of clean) {
    if (n === NAME_MAX) return `${out}…`;
    out += ch;
    n++;
  }
  return text.length > head.length ? `${out}…` : out;
}

/** An app version for display: the version when it is one (at most 64 characters), else null. */
const checkedApp = (app) => (isStr(app) && app.length <= VERSION_MAX && isVersion(app) ? app : null);

/** `app` as shown in a sentence: the version, or `an unknown version`. */
export function shownApp(app) {
  const v = checkedApp(app);
  return v === null ? 'an unknown version' : v;
}

/** `Dec 20, 2026, 14:03` (local, 24-hour), or `''` for a value that is not a finite instant `Date` can show (year 1 to 9999). */
export function backupWhen(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const date = localDate(ms);
  if (date === '') return '';
  return `${formatDate(date)}, ${localTime(ms)}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * The text after `Exported ` for a file's `exportedAt`: only an ISO 8601 date or date and time (what `toISOString` gives; `Date.parse` alone accepts odd
 * text), parsed with `Date.parse` and shown by `backupWhen`; `''` when it does not parse.
 */
function exportedWhen(exportedAt) {
  if (!isStr(exportedAt) || exportedAt.length > 40 || !ISO_DATE.test(exportedAt)) return '';
  const ms = Date.parse(exportedAt);
  return Number.isFinite(ms) ? backupWhen(ms) : '';
}

/** `3, 5, 9 and 100 more` for task positions: finite integers of at least 1 only, at most 10 shown. */
export function indexList(at) {
  const list = Array.isArray(at) ? at.filter((i) => Number.isSafeInteger(i) && i >= 0) : [];
  if (list.length === 0) return '';
  const shown = list.slice(0, LIST_MAX).map((i) => num(i + 1)).join(', ');
  return list.length > LIST_MAX ? `${shown} and ${num(list.length - LIST_MAX)} more` : shown;
}

/** `a.png, b.png and 3 more` for file names: each cut, at most 10 shown. */
export function nameList(names) {
  const list = Array.isArray(names) ? names : [];
  if (list.length === 0) return '';
  const shown = list.slice(0, LIST_MAX).map((n) => cutName(isStr(n) && n !== '' ? n : 'file')).join(', ');
  return list.length > LIST_MAX ? `${shown} and ${num(list.length - LIST_MAX)} more` : shown;
}

const GROUP_NAMES = Object.freeze({
  [KEYS.themes]: 'themes', [KEYS.settings]: 'settings', [KEYS.tiles]: 'tiles', themes: 'themes', settings: 'settings', tiles: 'tiles',
});

/** `themes`, `settings` or `tiles` for a group key or group name; `null` for any other value (a key is never shown). */
export function groupName(key) {
  return isStr(key) && Object.hasOwn(GROUP_NAMES, key) ? GROUP_NAMES[key] : null;
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** `themes`, `themes and tiles`, `themes, settings and tiles`: group names or keys; unknown ones are left out. */
function groupsText(groups) {
  const names = [...new Set((Array.isArray(groups) ? groups : []).map(groupName).filter((n) => n !== null))];
  if (names.length === 0) return 'some saved data';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---------- the causes ----------

const GENERIC_CAUSE = "storage didn't respond";

/** The clause for a cause of a failed write or read (v1.2.4's words): `full`, `lock-wait`, and "storage didn't respond" for every other cause, known or not. */
export function causeText(cause) {
  if (cause === 'full') return 'storage is full';
  if (cause === 'lock-wait') return 'another tab of the app is busy';
  return GENERIC_CAUSE;
}

/** The clause for one of the inline notice's causes: `full`, `unavailable` ("file storage isn't available"), `unreadable` ("a file can't be read"). */
export function inlineCauseText(cause) {
  if (cause === 'full') return 'storage is full';
  if (cause === 'unavailable') return "file storage isn't available";
  if (cause === 'unreadable') return "a file can't be read";
  return GENERIC_CAUSE;
}

// ---------- the words ----------

/** Every fixed sentence. A text with a number, a name or a date in it is a function of them (their arguments are checked by the caller's own code). */
export const DATA_WORDS = Object.freeze({
  unchanged: 'Nothing was changed.',
  // the Data tab
  tabTitle: 'Data',
  exportAll: 'Export all tasks',
  exporting: 'Exporting…',
  exportRunning: 'An export is running.',
  exportUnreadable: "Your saved tasks can't be read. Use Export raw data in the notice above the list.",
  exportUnreadableReason: "Your saved tasks can't be read, so they can't be exported as a list. Use Export raw data in the notice above the list.",
  includeAttachments: 'Include attachments in exports',
  includeAttachmentsReadOnly: "Settings can't be saved right now.",
  includeAttachmentsMalformed: "Your saved settings can't be read, so this can't be changed. Reset them from the notice above the list.",
  importFile: 'Import a file…',
  clearCompleted: 'Clear completed',
  clearEvents: 'Clear past & dismissed events',
  nothingToClear: 'Nothing to clear.',
  noBackups: 'No backups yet. One is saved before each update, import and restore, and once a day.',
  backupsUnlisted: (cause) => `Your backups can't be listed right now (${causeText(cause)}).`,
  backupsUnlistedPlain: "Your backups can't be listed right now.",
  unreadableBackup: "A backup that can't be read",
  countPending: '…',
  tasksUnreadable: "tasks can't be read",
  countUnknown: 'tasks not counted',
  restore: 'Restore',
  export: 'Export',
  delete: 'Delete',
  cancel: 'Cancel',
  close: 'Close',
  exportNow: 'Export now',
  merge: 'Merge',
  replace: 'Replace',
  notInFile: 'not in this file',
  notInCopy: 'not in this copy',
  filesDown: "File storage isn't available right now, so files actions can't be used.",
  // the notices' buttons
  actions: Object.freeze({
    export: 'Export',
    exportRaw: 'Export raw data',
    exportNow: 'Export now',
    restoreBackup: 'Restore a backup',
    importReplace: 'Import and replace',
    manageBackups: 'Manage backups',
    storage: 'Storage',
    reload: 'Reload',
    classic: 'Open the classic version',
    restore: 'Restore',
    resetGroup: 'Reset this group to defaults',
    dismiss: 'Dismiss',
    delete: 'Delete',
  }),
  rawNothing: 'Nothing to export: every saved key can be read now.',
  reloadToTry: 'Reload to try again.',
  // the first-load notice
  firstLoadBackups: 'The backups that exist:',
  // the import and restore dialogs
  importRaw: 'This is a raw data export. It can\'t be imported; it holds data the app couldn\'t read.',
  safetyNote: 'A safety backup is saved first.',
  // delete backup
  deleteBackupTitle: 'Delete this backup?',
  deleteBackupPre2: 'This copy from before the new version first ran is never made again.',
  backupDeleted: 'Backup deleted.',
  backupGone: 'This backup is gone.',
  // reset
  resetTitle: (group) => `Reset ${group} to the defaults?`,
  resetText: 'A safety backup of what is stored now is saved first.',
  resetConfirm: 'Reset',
  resetDone: (group) => `${capital(group)} reset to defaults.`,
  resetNoBackup: "Couldn't save the safety backup first, so nothing was reset.",
  // Clear completed
  completedRow: (n) => `Completed tasks: ${num(n)}`,
  eventsRow: (n) => `Past & dismissed events: ${num(n)}`,
  // the preview copy
  copyTitle: 'Preview copy',
  copyExport: 'Export',
  copyDelete: 'Delete now',
  copyQuestionTitle: 'Delete the preview copy?',
  copyQuestionText: "It holds the tasks, files and settings you had in the preview. Tasks you added only there are lost unless you export them first. Your real tasks aren't touched.",
  copyQuestionConfirm: 'Delete',
  copyHeld: 'Close the preview tab first: it is open in another tab.',
  copyDeleted: 'The preview copy is deleted.',
  copyDeleting: 'Deleting…',
  copyGone: 'The preview copy is gone already.',
  copyExportIt: 'Export it',
  copyDeleteIt: 'Delete it now',
  // storage
  storageUnknown: "Your browser doesn't say how much space is used.",
  persistedGranted: 'Persistent storage: granted',
  persistedNot: 'Persistent storage: not granted',
  persistedUnknown: 'Persistent storage: unknown',
  persistMissing: "This browser can't keep the site's data for good.",
  persistRequest: 'Request',
  persistNo: 'The browser said no. It may allow it later, for example once the site is bookmarked or installed.',
  persistSilent: "The browser didn't answer. It may be asking you in its address bar.",
  safariLine: "Safari may delete this site's data after 7 days without a visit unless the app is installed to the Home Screen. On an iPhone or iPad, install it or export regularly. An app installed from Safari starts empty: export your tasks first, then import them in it.",
  // the files question and the gaps dialog of an export
  gapsTitle: 'Exported, with gaps',
  // the old-tab question
  foreignTitle: 'An older tab replaced your tasks',
  foreignPutBack: 'Put back the tasks shown here',
  foreignKeep: "Keep the other tab's list",
  foreignExport: 'Export them',
  foreignAsk: "Put back the tasks shown here, or keep the other tab's list?",
  foreignShadowAsk: 'Keep the stored list to go on.',
  // results
  undone: 'Undone.',
  undoDiscards: ' Undo discards changes made since.',
  undoUnsure: "Couldn't undo your tasks: the list from before can't be read, so it wasn't put back. The safety backup saved first holds it.",
  undoUnsureImport: "Couldn't undo your tasks: the list from before can't be read, so it wasn't put back. The 'Before an import' backup in Settings › Data holds it.",
  undoUnsureRestore: "Couldn't undo your tasks: the list from before can't be read, so it wasn't put back. The 'Before a restore' backup in Settings › Data holds it.",
  undoneKept: 'Undone. Changes made elsewhere were kept.',
  alreadyUndone: 'Already undone.',
  undoNothing: 'Nothing was undone: the changes were made again elsewhere.',
  putBackDone: 'Put back the tasks from before. Undo discards changes made since.',
  putBackChanged: 'Your tasks changed meanwhile, so nothing was put back. Try Restore again.',
  putBackNone: 'Nothing was put back: the list stored now is the one from before.',
  gaveUp: 'Answer the question about the older tab first.',
  // v1.4.2: the store's refusal of a move or swap of an item whose id another item shares (the list words it as `moveRepeated`; no Data surface moves items)
  repeatedMove: "An item shares its id with another one, so it can't be moved.",
  // the inline notice
  inlineManage: 'Manage backups',
  // Stored files (v1.7.3): the two rows, the buttons and why nothing is cleaned up
  waitingLead: 'Files waiting to be deleted:',
  waitingUnknown: "Files waiting to be deleted: can't be checked right now.",
  unusedIntro: 'Unused files: files left behind by older versions, that no task, saved tile, default icon or backup uses.',
  noUnused: 'No unused files.',
  findUnused: 'Find unused files',
  deleteUnused: 'Delete unused files',
  looking: 'Looking…',
  checking: 'Checking…',
  cleanupOutdated: 'This tab runs an older version of the app. Reload it first.',
  cleanupBackups: "A backup can't be read right now, so nothing is cleaned up: it may use some of these files. A reload may help.",
  cleanupTasks: "Your saved tasks can't be read, so no file can be called unused.",
  cleanupNoList: 'There is no saved task list in this browser, so no file can be called unused.',
  cleanupSeal: 'An older tab just changed your tasks. Reload the page.',
  cleanupMarker: 'An older tab changed your tasks less than a day ago. Try again tomorrow.',
  cleanupProtected: "The list of files in use can't be read. Reload the page.",
  cleanupTiles: "Your saved tiles can't be read. Reset them from the notice above the list.",
  cleanupOneIcon: "One of your saved icons can't be read, so no file can be called unused.",
  cleanupSettings: "Your saved settings can't be read. Reset them from the notice above the list.",
  cleanupDefaultIcon: "Your default icon can't be read. Choose another, or None, in Settings › General.",
  cleanupChanged: 'Another tab changed this list of files. Look at it again.',
});

/** The files question of an export when file storage is down (v1.3.8, item 7). */
export const FILES_QUESTION = Object.freeze({
  title: "File storage isn't available",
  text: 'Export your tasks without their stored files? Icons and attachments become placeholders that an import leaves out.',
  confirmLabel: 'Export without files',
  cancelLabel: 'Cancel',
});

// ---------- the words of results ----------

const ACTIONS = Object.freeze(['generic', 'import', 'restore', 'export', 'delete', 'reset', 'answer', 'clear']);
const VERB = Object.freeze({
  generic: 'changed', import: 'imported', restore: 'restored', export: 'exported', delete: 'deleted', reset: 'reset', answer: 'changed', clear: 'cleared',
});

/** A sentence for a refusal's `reason`, by the action that was refused (`ACTIONS`), from the result's own fields (`detail`: `at`, `why`, `key`, `what`, `cause`). */
export function reasonText(reason, detail = {}, action = 'generic') {
  if (!ACTIONS.includes(action)) throw fail('reasonText', 'action must be one of the known actions');
  const d = isObj(detail) ? detail : {};
  const verb = VERB[action];
  switch (reason) {
    case 'not-json':
    case 'unknown-format': return "This file isn't an export of Master Procrastinator.";
    case 'mp-backup': return 'This is an internal backup file. In Settings › Data, export a backup to get a file you can import.';
    case 'mp-theme': return 'This is a theme file. Import it in Settings › Appearance.';
    case 'raw-export': return DATA_WORDS.importRaw;
    case 'newer-version': return 'This file was exported by a newer version of the app. Reload to update, then try again.';
    case 'unreadable-file': {
      const list = indexList(d.at);
      return list === '' ? `Some tasks in this file can't be read, so nothing was ${verb}.` : `Some tasks in this file can't be read (items ${list}), so nothing was ${verb}.`;
    }
    case 'files': return `File storage isn't available right now, so nothing ${action === 'import' || action === 'restore' ? `can be ${verb}` : 'was changed'}.`;
    case 'not-loaded':
    case 'closed': return "The app isn't ready. Reload the page.";
    case 'malformed': {
      const g = groupName(d.key);
      return g === null ? "Some saved data can't be read, so it can't take part. Untick it, or reset it from the notice." : `Your saved ${g} can't be read, so they can't take part. Untick them, or reset them from the notice.`;
    }
    case 'size': return `This would make your saved data too large for the browser, so nothing was ${verb}.`;
    case 'read-only': return readOnlyText(d.why);
    case 'changed': return `Your saved data changed meanwhile, so nothing was ${verb}.`;
    case 'stale-plan': return 'Your tasks changed meanwhile. Try again.';
    case 'done': return DATA_WORDS.alreadyUndone;
    case 'missing': return DATA_WORDS.backupGone;
    case 'unreadable-backup': return "This backup's tasks can't be read. Export it to keep its raw data.";
    case 'unreadable': return "Your saved tasks can't be read, so nothing was changed.";
    case 'inline': return "Some tasks hold files that aren't in storage yet, so they can't be changed until the move succeeds.";
    case 'foreign-pending': return DATA_WORDS.gaveUp;
    case 'file-gone': return 'A file this needs is no longer stored, so nothing was changed.';
    case 'repeated': return DATA_WORDS.repeatedMove;
    // v1.5.2: the store's refusal of a move to another day whose date another tab changed since (the list words it as `dateChanged`; no Data surface moves items)
    case 'date-changed': return "An item's date changed meanwhile, so it wasn't moved.";
    case 'first-load': return "Couldn't save the safety backup the new version makes first, so nothing was changed.";
    case 'not-malformed': {
      const g = groupName(d.key);
      return g === null ? 'That can be read again; nothing to reset.' : `${capital(g)} can be read again; nothing to reset.`;
    }
    case 'no-memory': return 'There is no list of this page to put back.';
    case 'not-pending': return 'There is nothing to answer any more.';
    default: return `${DATA_WORDS.unchanged} ${capital(causeText(d.cause))}.`;
  }
}

/**
 * The sentence for a result that is not a success of its action: `refused` (its reason), `failed` (its cause, by its stage), `missing`, and any other status
 * (unknown: "Nothing was changed." and the generic cause). Never the raw status, reason or cause. `action` is one of `generic`, `import`, `restore`,
 * `export`, `delete`, `reset`, `answer`, `clear`.
 */
export function refusalText(result, action = 'generic') {
  if (!isObj(result)) throw fail('refusalText', 'result must be an object');
  if (!ACTIONS.includes(action)) throw fail('refusalText', 'action must be one of the known actions');
  switch (result.status) {
    case 'refused': return reasonText(result.reason, result, action);
    case 'failed': return `Nothing was ${VERB[action]}: ${causeText(result.cause)}.`;
    case 'missing': return DATA_WORDS.backupGone;
    default: return `${DATA_WORDS.unchanged} ${capital(causeText(result.cause))}.`;
  }
}

// ---------- backups ----------

/** The label of a backup record (`{ kind, app }`; a preview's `backup` too): §4.9's words, `Backup` for an unknown kind. */
export function backupLabel(rec) {
  if (!isObj(rec)) throw fail('backupLabel', 'rec must be an object');
  switch (rec.kind) {
    case 'pre2': return 'Before the new version';
    case 'prerelease': {
      const app = checkedApp(rec.app);
      return app === null ? 'Before an update' : `Before ${app}`;
    }
    case 'daily': return 'Daily';
    case 'preimport': return 'Before an import';
    case 'prerestore': return 'Before a restore';
    case 'foreign': return 'Replaced by an older tab';
    case 'shadow': return 'Latest automatic copy';
    default: return 'Backup';
  }
}

/** `made by 1.3.7`, or `made by an unknown version`. */
export const backupMadeBy = (app) => `made by ${shownApp(app)}`;

/** The count clause of a row: `…` until known, `n tasks`, `tasks can't be read`, or `tasks not counted` for a failed count. */
export function backupCountText(summary) {
  if (summary === undefined || summary === null) return DATA_WORDS.countPending;
  if (!isObj(summary) || summary.status !== 'ok') return DATA_WORDS.countUnknown;
  if (summary.tasks === 'unreadable') return DATA_WORDS.tasksUnreadable;
  return countOf(summary.count, 'task');
}

/** A row button's accessible name: `Restore Before 1.3.7, Dec 20, 2026, 14:03` (`verb` is Restore, Export or Delete). */
export function backupAria(verb, rec) {
  if (!['Restore', 'Export', 'Delete'].includes(verb)) throw fail('backupAria', 'verb must be Restore, Export or Delete');
  const when = backupWhen(isObj(rec) ? rec.createdAt : undefined);
  return `${verb} ${backupLabel(rec)}${when === '' ? '' : `, ${when}`}`;
}

/** `Before 1.3.7, Dec 20, 2026, 14:03.` (a clause left out when its date is not shown). */
function labelWhen(rec) {
  const when = backupWhen(isObj(rec) ? rec.createdAt : undefined);
  return `${backupLabel(rec)}${when === '' ? '' : `, ${when}`}`;
}

// ---------- stored files (v1.7.3) ----------

/** A size by `sizeOf`; a value that is not a size is 0. */
const bytesText = (bytes) => sizeOf(Number.isFinite(bytes) && bytes >= 0 ? bytes : 0);

/**
 * Row 1 of Stored files, from `cleanupInfo()`'s `waiting` (`null` when the files can't be checked) at `now`: the count, the size (left out when
 * `bytes` is null) and, when `after` is a time, when the last of them goes (`at the next check` once it has passed).
 */
export function waitingRow(waiting, now) {
  if (!Number.isFinite(now)) throw fail('waitingRow', 'now must be a number');
  if (!isObj(waiting)) return DATA_WORDS.waitingUnknown;
  const { count, bytes, after } = waiting;
  if (!isCount(count)) return `${DATA_WORDS.waitingLead} 0`;
  const head = `${DATA_WORDS.waitingLead} ${num(count)}${bytes === null ? '' : ` (${bytesText(bytes)})`}.`;
  if (!Number.isFinite(after)) return head;
  const one = count === 1;
  const unless = `unless something uses ${one ? 'it' : 'them'} again.`;
  if (after <= now) return `${head} ${one ? 'It goes' : 'They go'} at the next check, ${unless}`;
  const when = backupWhen(after);
  return when === '' ? head : `${head} ${one ? 'It goes' : 'The last of them goes'} after ${when}, ${unless}`;
}

/** `You can delete them after <when>.`, the reason while a look is under a day old. */
function waitText(count, readyAt) {
  const when = backupWhen(readyAt);
  const what = count === 1 ? 'it' : 'them';
  return when === '' ? `You can delete ${what} a day after ${count === 1 ? 'it was' : 'they were'} found.` : `You can delete ${what} after ${when}.`;
}

/**
 * The sentence for a stop of the cleanup (`CLEANUP_STOPS`) or a refusal of the press (`CLEANUP_REFUSALS`), or `null` for any other value.
 * `detail`: `groups` (`store.state().groups`, for `tiles` and `settings`), `count` and `readyAt` (for `too-early`).
 */
export function cleanupStopText(reason, detail = {}) {
  const d = isObj(detail) ? detail : {};
  const malformed = (key) => isObj(d.groups) && d.groups[key] === 'malformed';
  switch (reason) {
    case 'outdated': return DATA_WORDS.cleanupOutdated;
    case 'files': return DATA_WORDS.filesDown;
    case 'backups': return DATA_WORDS.cleanupBackups;
    case 'tasks': return DATA_WORDS.cleanupTasks;
    case 'no-list': return DATA_WORDS.cleanupNoList;
    case 'seal': return DATA_WORDS.cleanupSeal;
    case 'marker': return DATA_WORDS.cleanupMarker;
    case 'protected': return DATA_WORDS.cleanupProtected;
    case 'tiles': return malformed(KEYS.tiles) ? DATA_WORDS.cleanupTiles : DATA_WORDS.cleanupOneIcon;
    case 'settings': return malformed(KEYS.settings) ? DATA_WORDS.cleanupSettings : DATA_WORDS.cleanupDefaultIcon;
    case 'changed': return DATA_WORDS.cleanupChanged;
    case 'too-early': return waitText(d.count, d.readyAt);
    default: return null;
  }
}

/**
 * Row 2 of Stored files, as `{ text, reason }`: `found` is `cleanupInfo()`'s (`null` for no look), `stop` the sentence of what stops the cleanup
 * now (or null), `noneFound` whether the last look of this opening found nothing. `reason` is why its button is off: the stop, else, for a look
 * under a day old, when its files can be deleted. It stands at the end of `text` too.
 */
export function unusedRow(found, options = {}) {
  const { now, stop = null, noneFound = false } = options;
  if (!Number.isFinite(now)) throw fail('unusedRow', 'now must be a number');
  let head;
  let wait = null;
  if (!isObj(found)) {
    head = noneFound ? DATA_WORDS.noUnused : DATA_WORDS.unusedIntro;
  } else {
    const when = backupWhen(found.scannedAt);
    head = `Unused files: ${num(found.count)} (${bytesText(found.bytes)})${when === '' ? '' : `, found ${when}`}.`;
    if (now < found.readyAt) wait = waitText(found.count, found.readyAt);
  }
  const reason = stop ?? wait;
  return Object.freeze({ text: reason === null ? head : `${head} ${reason}`, reason });
}

/** The press's question for the look `found`: `{ title, text }`. */
export function cleanupQuestion(found) {
  if (!isObj(found)) throw fail('cleanupQuestion', 'found must be an object');
  const one = found.count === 1;
  const when = backupWhen(found.scannedAt);
  const at = when === '' ? '' : ` (${when})`;
  const size = bytesText(found.bytes);
  const text = one
    ? `When it was found${at}, nothing in the app used this file (${size}). It is checked again now. If it is still unused, it is kept for 24 more hours, then deleted if nothing uses it. This can't be undone.`
    : `When they were found${at}, nothing in the app used these files (${size}). Each one is checked again now. Those still unused are kept for 24 more hours, then deleted if nothing uses them. This can't be undone.`;
  return Object.freeze({ title: `Delete ${countOf(found.count, 'unused file')}?`, text });
}

const toast = (text, kind = 'info') => Object.freeze({ text, kind });

/** The toast of the look, `{ text, kind }`, from `store.findUnusedFiles()`'s result; `detail` as `cleanupStopText`'s. */
export function cleanupFindOutcome(result, detail = {}) {
  if (!isObj(result)) throw fail('cleanupFindOutcome', 'result must be an object');
  if (result.status === 'written') return toast(`Found ${countOf(result.count, 'unused file')} (${bytesText(result.bytes)}).`);
  if (result.status === 'noop') return toast(DATA_WORDS.noUnused);
  const stop = result.status === 'refused' ? cleanupStopText(result.reason, detail) : null;
  return toast(stop ?? refusalText(result), 'error');
}

/** The toast of the press, `{ text, kind }`, from `store.deleteUnusedFiles()`'s result; `detail` as `cleanupStopText`'s. */
export function cleanupDeleteOutcome(result, detail = {}) {
  if (!isObj(result)) throw fail('cleanupDeleteOutcome', 'result must be an object');
  const n = (v) => (isCount(v) ? v : 0);
  const kept = n(result.kept);
  const gone = n(result.gone);
  if (result.status === 'written') {
    const when = backupWhen(result.after);
    const parts = [`${countOf(result.queued, 'file')} will be deleted ${when === '' ? 'in 24 hours' : `after ${when}`}.`];
    if (kept > 0) parts.push(`${num(kept)} ${kept === 1 ? 'is in use again and stays' : 'are in use again and stay'}.`);
    if (gone > 0) parts.push(`${num(gone)} ${gone === 1 ? 'is gone or was' : 'are gone or were'} waiting already.`);
    return toast(parts.join(' '));
  }
  if (result.status === 'noop') {
    const one = kept + gone === 1;
    const those = one ? 'that file is' : 'those files are';
    if (gone === 0) return toast(`Nothing to delete: ${those} in use again.`);
    if (kept === 0) return toast(`Nothing to delete: ${those} gone or already waiting to be deleted.`);
    return toast(`Nothing to delete: ${those} in use again, gone or already waiting to be deleted.`);
  }
  const stop = result.status === 'refused' ? cleanupStopText(result.reason, detail) : null;
  return toast(stop ?? refusalText(result), 'error');
}

// ---------- import and restore ----------

/** The import dialog's title: `Import <file name>` with the name cut and cleaned (a name with nothing left is `Import a file`). */
export function importTitle(name) {
  const n = cutName(name);
  return n === '' ? 'Import a file' : `Import ${n}`;
}

const MERGE_PARTS = Object.freeze([
  ['new', 'new'], ['updated', 'updated'], ['conflicts', 'conflicts'], ['unchanged', 'unchanged'],
]);

function mergeLine(m) {
  const c = isObj(m.counts) ? m.counts : {};
  const parts = [];
  for (const [field, word] of MERGE_PARTS) if (isCount(c[field])) parts.push(`${num(c[field])} ${word}`);
  if (isCount(c.keptNewer)) parts.push(`${num(c.keptNewer)} kept (yours is newer)`);
  const head = parts.length === 0 ? 'Merge: no changes.' : `Merge: ${parts.join(', ')}.`;
  return `${head} Tasks you deleted here come back if they're in the file.`;
}

function replaceLine(preview) {
  const r = preview.replace;
  const local = isObj(preview.local) ? preview.local : {};
  // a list that can't be read has no count to show: its line is the file's alone
  const base = local.readable === false ? `Replace: the file's ${countOf(r.count, 'task')} ${r.count === 1 ? 'takes its' : 'take their'} place.` : `Replace: your ${countOf(local.count, 'task')} become the file's ${num(r.count)}.`;
  return isCount(r.keptInline) ? `${base} ${num(r.keptInline)} of yours whose files aren't in storage yet are kept.` : base;
}

/** The lines of the import dialog's summary, from `io.previewImport`'s `preview`. See the brief's item 16. */
export function importSummary(preview) {
  if (!isObj(preview) || !isObj(preview.replace)) throw fail('importSummary', 'preview must be a preview');
  const lines = [];
  const when = exportedWhen(preview.exportedAt);
  if (preview.shape === 'v1') {
    lines.push(when === '' ? 'A classic export.' : `A classic export, exported ${when}.`);
  } else {
    const by = checkedApp(preview.app) === null ? 'by an unknown version' : `by version ${checkedApp(preview.app)}`;
    lines.push(when === '' ? `Exported ${by}.` : `Exported ${when} ${by}.`);
  }
  const local = isObj(preview.local) ? preview.local : {};
  if (local.readable === false) {
    lines.push("Your saved tasks can't be read. Replace puts the file's tasks in their place; a safety backup keeps what is stored now.");
  } else if (isObj(preview.merge)) {
    lines.push(mergeLine(preview.merge));
    const c = isObj(preview.merge.counts) ? preview.merge.counts : {};
    if (isCount(c.skippedInline)) lines.push(`${countOf(c.skippedInline, 'task')} in the file ${c.skippedInline === 1 ? 'is' : 'are'} skipped: yours with the same id still ${c.skippedInline === 1 ? 'holds' : 'hold'} files that aren't in storage yet.`);
    if (isCount(c.skippedUnprintable)) lines.push(`${countOf(c.skippedUnprintable, 'task')} of yours can't be compared, so ${c.skippedUnprintable === 1 ? 'it is' : 'they are'} left as ${c.skippedUnprintable === 1 ? 'it is' : 'they are'}.`);
  }
  lines.push(replaceLine(preview));
  if (isCount(preview.replace.skippedInline)) {
    lines.push(`${countOf(preview.replace.skippedInline, 'task')} in the file ${preview.replace.skippedInline === 1 ? 'is' : 'are'} left out: yours with the same id still ${preview.replace.skippedInline === 1 ? 'holds' : 'hold'} files that aren't in storage yet.`);
  }
  const mf = isObj(preview.merge) && isObj(preview.merge.files) ? preview.merge.files : null;
  const rf = isObj(preview.replace.files) ? preview.replace.files : null;
  const filesText = (f) => `${countOf(f.count, 'file')}, ${sizeOf(Number.isFinite(f.bytes) && f.bytes >= 0 ? f.bytes : 0)}`;
  if (mf !== null && rf !== null && mf.count === rf.count && mf.bytes === rf.bytes) {
    if (isCount(rf.count)) lines.push(filesText(rf));
  } else {
    if (mf !== null && isCount(mf.count)) lines.push(`Merge stores ${filesText(mf)}.`);
    if (rf !== null && isCount(rf.count)) lines.push(`Replace stores ${filesText(rf)}.`);
  }
  return lines;
}

/** A tick box of a dialog: `{ id, label, checked, disabled, reason, lines }` (`reason` set only when disabled; `lines` what ticking it changes). */
const box = (id, label, checked, reason, lines) => Object.freeze({ id, label, checked: reason === null && checked, disabled: reason !== null, reason, lines: Object.freeze(lines) });

const SETTING_LABELS = Object.freeze({
  view: 'View',
  calendarMode: 'Calendar mode',
  showCreated: 'Show date created',
  defaultColor: 'Default color',
  defaultIconId: 'Default icon',
  particles: 'Particles',
  'particles.on': 'Particles',
  'particles.count': 'Particle count',
  'particles.max': 'Particle maximum',
  lastLightTheme: 'Last light theme',
  lastDarkTheme: 'Last dark theme',
  sort: 'Sort',
  filterType: 'Show',
  toolbarSearch: 'Search in the toolbar',
  includeAttachments: 'Include attachments in exports',
});

const ENUM_VALUES = Object.freeze({
  view: Object.freeze({ list: 'List', calendar: 'Calendar' }),
  calendarMode: Object.freeze({ month: 'Month', week: 'Week' }),
  sort: Object.freeze({ manual: 'Manual order', dueAsc: 'Due date, earliest first', dueDesc: 'Due date, latest first', title: 'Title' }),
  filterType: Object.freeze({ all: 'All', tasks: 'Tasks', events: 'Events' }),
});

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * One settings change as `Label: value` (a fixed field map; a value only after its own check: a boolean as on or off, an enum by its own label, a number as
 * an integer, a color only as a hex color, a theme or icon id never), or `null` for a field outside the map: an unknown field name is never shown.
 */
export function settingsChange(field, value) {
  if (!isStr(field) || !Object.hasOwn(SETTING_LABELS, field)) return null;
  const label = SETTING_LABELS[field];
  if (Object.hasOwn(ENUM_VALUES, field)) {
    const table = ENUM_VALUES[field];
    return isStr(value) && Object.hasOwn(table, value) ? `${label}: ${table[value]}` : label;
  }
  if (typeof value === 'boolean') return `${label}: ${value ? 'on' : 'off'}`;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return `${label}: ${num(value)}`;
  if (field === 'defaultColor' && isStr(value) && HEX.test(value)) return `${label}: ${value.toLowerCase()}`;
  if ((field === 'defaultColor' || field === 'defaultIconId') && value === null) return `${label}: none`;
  return label;
}

function themesLines(g) {
  const lines = [];
  if (isCount(g.added)) lines.push(`${countOf(g.added, 'theme')} added${isCount(g.copies) ? `, ${num(g.copies)} as a copy` : ''}`);
  else if (isCount(g.copies)) lines.push(`${countOf(g.copies, 'theme')} added as a copy`);
  if (isCount(g.unchanged)) lines.push(`${num(g.unchanged)} already here`);
  if (isCount(g.invalid)) lines.push(`${countOf(g.invalid, 'theme')} in the file can't be used`);
  return lines.length === 0 ? ['No changes'] : lines;
}

function tilesLines(g) {
  const lines = [];
  if (isCount(g.colorsAdded)) lines.push(`${countOf(g.colorsAdded, 'color')} added`);
  if (isCount(g.iconsAdded)) lines.push(`${countOf(g.iconsAdded, 'icon')} added`);
  for (const f of Array.isArray(g.defaults) ? g.defaults : []) {
    if (f === 'defaultColor') lines.push('Default color changes');
    else if (f === 'defaultIconId') lines.push('Default icon changes');
  }
  for (const f of Array.isArray(g.kept) ? g.kept : []) {
    if (f === 'colors' || f === 'icons') lines.push(`Your saved ${f} can't take the file's, so they stay as they are`);
  }
  return lines.length === 0 ? ['No changes'] : lines;
}

function settingsLines(g, ignoredNote) {
  const lines = [];
  for (const c of Array.isArray(g.changes) ? g.changes : []) {
    const text = isObj(c) ? settingsChange(c.field, c.value) : null;
    if (text !== null) lines.push(text);
  }
  if (ignoredNote && Array.isArray(g.ignored) && g.ignored.includes('particles.max')) lines.push('Particle max above yours is ignored');
  return lines.length === 0 ? ['No changes'] : lines;
}

const WHY = (name) => `your saved ${name} can't be read`;

/** The three tick boxes of the import dialog (`themes`, `tiles`, `settings`): tiles and themes on, settings off, a box off and disabled when the group isn't in the file or isn't readable here. */
export function importGroups(preview) {
  if (!isObj(preview) || !isObj(preview.groups)) throw fail('importGroups', 'preview must be a preview');
  const g = preview.groups;
  const one = (id, label, name, group, on, lines) => {
    if (!isObj(group) || group.inFile !== true) return box(id, label, false, DATA_WORDS.notInFile, []);
    if (group.state === 'malformed') return box(id, label, false, WHY(name), []);
    return box(id, label, on, null, lines(group));
  };
  return Object.freeze([
    one('themes', 'Themes', 'themes', g.themes, true, themesLines),
    one('tiles', 'Tiles and default color and icon', 'tiles', g.tiles, true, tilesLines),
    one('settings', 'Settings', 'settings', g.settings, false, (x) => settingsLines(x, true)),
  ]);
}

const SIZE_REASON = {
  import: 'This would make your saved data too large for the browser, so nothing can be imported.',
  restore: 'This would make your saved data too large for the browser, so nothing can be restored.',
};

/**
 * Whether Merge and Replace may be clicked, as `{ merge: { disabled, reason }, replace: { disabled, reason } }`. Merge is off when the saved list can't be
 * read. A mode is off when its `sizeOk` is false and either every group fits (so the tasks or the files are the problem) or a ticked group is the one over
 * its limit; a group over its limit that is unticked leaves the choice to the apply, which checks the sizes again. `boxes` is `{ themes, tiles, settings }`
 * (booleans; absent: all ticked).
 */
export function importGates(preview, boxes = { themes: true, tiles: true, settings: true }) {
  if (!isObj(preview) || !isObj(preview.replace)) throw fail('importGates', 'preview must be a preview');
  if (!isObj(boxes)) throw fail('importGates', 'boxes must be an object');
  const blocked = (part) => {
    if (part.sizeOk !== false) return false;
    const over = isObj(part.groupsOk) ? ['themes', 'tiles', 'settings'].filter((n) => part.groupsOk[n] === false) : [];
    if (over.length === 0) return true;
    return over.some((n) => boxes[n] !== false);
  };
  const off = (disabled, reason) => Object.freeze({ disabled, reason: disabled ? reason : '' });
  const merge = isObj(preview.merge)
    ? off(blocked(preview.merge), SIZE_REASON.import)
    : off(true, "Your saved tasks can't be read, so they can't be merged. Replace puts the file's tasks in their place.");
  return Object.freeze({ merge, replace: off(blocked(preview.replace), SIZE_REASON.import) });
}

/** The lines of the restore dialog (§4.9), from `io.previewRestore`'s `preview`. */
export function restoreSummary(preview) {
  if (!isObj(preview) || !isObj(preview.backup) || !isObj(preview.tasks)) throw fail('restoreSummary', 'preview must be a preview');
  const t = preview.tasks;
  const lines = [`${labelWhen(preview.backup)}.`, `${countOf(t.count, 'task')} in this copy.`];
  if (isCount(t.changedSince)) {
    lines.push(`${countOf(t.changedSince, 'task')} changed since this copy will go back to how ${t.changedSince === 1 ? 'it was' : 'they were'}.`);
  }
  const missing = Array.isArray(t.missingFiles) ? t.missingFiles.length : 0;
  if (missing > 0) lines.push(`${countOf(missing, 'task')} ${missing === 1 ? 'has' : 'have'} files that ${missing === 1 ? 'is' : 'are'} missing from storage; ${missing === 1 ? 'it comes' : 'they come'} back without them.`);
  if (isCount(t.keptInline)) lines.push(`${countOf(t.keptInline, 'task')} of yours whose files aren't in storage yet ${t.keptInline === 1 ? 'is' : 'are'} kept.`);
  if (isObj(preview.local) && preview.local.readable === false) {
    lines.push("Your saved tasks can't be read. The restore puts this copy's tasks in their place; a safety backup keeps what is stored now.");
  }
  return lines;
}

/** The three tick boxes of the restore dialog: all off (§4.9), disabled when not in the backup, unreadable in it or unreadable here. */
export function restoreGroups(preview) {
  if (!isObj(preview) || !isObj(preview.groups)) throw fail('restoreGroups', 'preview must be a preview');
  const g = preview.groups;
  const one = (id, label, name, group, lines) => {
    if (!isObj(group) || group.inBackup !== true) return box(id, label, false, group !== undefined && isObj(group) && group.malformed === true ? `this copy's ${name} can't be read` : DATA_WORDS.notInCopy, []);
    if (group.state === 'malformed') return box(id, label, false, WHY(name), []);
    return box(id, label, false, null, lines(group));
  };
  const themes = (x) => {
    const lines = [];
    if (isCount(x.replaced)) lines.push(`${countOf(x.replaced, 'theme')} replaced`);
    if (isCount(x.added)) lines.push(`${countOf(x.added, 'theme')} added`);
    if (x.activeTheme === true) lines.push('The active theme comes back');
    return lines.length === 0 ? ['No changes'] : lines;
  };
  return Object.freeze([
    one('themes', 'Themes', 'themes', g.themes, themes),
    one('tiles', 'Tiles and defaults', 'tiles', g.tiles, tilesLines),
    one('settings', 'Settings', 'settings', g.settings, (x) => settingsLines(x, false)),
  ]);
}

/** Whether Restore may be clicked, `{ restore: { disabled, reason } }`: off when a ticked group would be over its size limit. */
export function restoreGates(preview, boxes = { themes: false, tiles: false, settings: false }) {
  if (!isObj(preview) || !isObj(preview.groups)) throw fail('restoreGates', 'preview must be a preview');
  if (!isObj(boxes)) throw fail('restoreGates', 'boxes must be an object');
  const over = ['themes', 'tiles', 'settings'].some((n) => boxes[n] === true && isObj(preview.groups[n]) && preview.groups[n].sizeOk === false);
  return Object.freeze({ restore: Object.freeze({ disabled: over, reason: over ? SIZE_REASON.restore : '' }) });
}

/**
 * An outcome of an apply for a dialog: `{ kind: 'info' | 'error', text, undo, closeDialog, exportNow, repreview }`. `undo` is true when the result carries an
 * undo record to offer; `closeDialog` whether the dialog is done; `exportNow` whether Export now is shown; `repreview` is `'stale'`, `'changed'` or `null`
 * (the dialog compares again once and says the numbers are new).
 */
const outcome = (kind, text, extra = {}) => Object.freeze({
  kind, text, undo: false, closeDialog: false, exportNow: false, repreview: null, ...extra,
});

const GROUP_RESULT_NAMES = Object.freeze({ themes: 'themes', tiles: 'tiles', settings: 'settings' });

function failedGroups(result) {
  const list = Array.isArray(result.failed) ? result.failed : [];
  const names = list.map((f) => (isObj(f) && Object.hasOwn(GROUP_RESULT_NAMES, f.group) ? f.group : null)).filter((n) => n !== null);
  const cause = list.find((f) => isObj(f))?.cause;
  return { names, cause };
}

function writtenGroups(result) {
  const g = isObj(result.groups) ? result.groups : {};
  return ['themes', 'tiles', 'settings'].filter((n) => isObj(g[n]) && g[n].status === 'written');
}

function importCounts(result) {
  const t = isObj(result.tasks) ? result.tasks : {};
  const c = isObj(t.counts) ? t.counts : {};
  const parts = [];
  for (const [field, word] of [['new', 'new'], ['updated', 'updated'], ['conflicts', 'conflicts']]) if (isCount(c[field])) parts.push(`${num(c[field])} ${word}`);
  const skipped = (isCount(c.skippedInline) ? c.skippedInline : 0) + (isCount(c.skippedChanged) ? c.skippedChanged : 0) + (isCount(c.skippedUnprintable) ? c.skippedUnprintable : 0);
  if (skipped > 0) parts.push(`${num(skipped)} skipped`);
  const names = writtenGroups(result);
  if (names.length > 0) parts.push(groupsText(names));
  return parts;
}

/** The outcome of `io.applyImport`'s result, as `outcome` above describes it. A written result's `undo` is true when it has a record. */
export function importOutcome(result) {
  if (!isObj(result) || !isStr(result.status)) throw fail('importOutcome', 'result must be a result');
  const hasUndo = isObj(result.undo);
  switch (result.status) {
    case 'written': {
      if (result.mode === 'replace') {
        const t = isObj(result.tasks) ? result.tasks : {};
        const n = isObj(t.counts) ? t.counts.written : 0;
        return outcome('info', `Replaced your tasks with the file's (${num(n)}). Undo discards changes made since.`, { undo: hasUndo, closeDialog: true });
      }
      const parts = importCounts(result);
      return outcome('info', parts.length === 0 ? 'Imported.' : `Imported: ${parts.join(', ')}.`, { undo: hasUndo, closeDialog: true });
    }
    case 'noop': return outcome('info', 'Nothing to import: your tasks already match this file.', { closeDialog: true });
    case 'partial': {
      const { names, cause } = failedGroups(result);
      const t = isObj(result.tasks) ? result.tasks : {};
      const lead = t.status === 'written' ? 'Tasks imported' : 'Part of the import was saved';
      // a Replace's Undo writes the whole list from before back, as a restore's does: it warns where it is offered
      const warn = hasUndo && result.mode === 'replace' && t.status === 'written' ? DATA_WORDS.undoDiscards : '';
      return outcome('error', `${lead}; ${groupsText(names)} couldn't be saved: ${causeText(cause)}.${warn}`, { undo: hasUndo, exportNow: true });
    }
    case 'failed':
      return result.stage === 'backup'
        ? outcome('error', `Couldn't save a safety backup first (${causeText(result.cause)}), so nothing was imported.`, { exportNow: true })
        : outcome('error', `Nothing was imported: ${causeText(result.cause)}.`);
    case 'refused':
      if (result.reason === 'stale-plan') return outcome('error', 'Your tasks changed meanwhile; the numbers are new.', { repreview: 'stale' });
      if (result.reason === 'changed') {
        const saved = isStr(result.backupId) ? ' A safety backup was saved; each try saves one, and only the newest 3 are kept.' : '';
        return outcome('error', `Your tasks changed meanwhile; the numbers are new.${saved}`, { repreview: 'changed' });
      }
      return outcome('error', reasonText(result.reason, result, 'import'));
    default: return outcome('error', refusalText(result, 'import'));
  }
}

/** The outcome of `io.applyRestore`'s result for the copy named `label` (`labelWhen`'s text or a plain label). */
export function restoreOutcome(result, label) {
  if (!isObj(result) || !isStr(result.status)) throw fail('restoreOutcome', 'result must be a result');
  const name = cutName(isStr(label) && label !== '' ? label : 'the copy');
  const hasUndo = isObj(result.undo);
  switch (result.status) {
    case 'written': return outcome('info', `Restored ${name}. Undo discards changes made since.`, { undo: hasUndo, closeDialog: true });
    case 'noop': return outcome('info', 'Nothing to restore: your tasks already match this copy.', { closeDialog: true });
    case 'partial': {
      const { names, cause } = failedGroups(result);
      return outcome('error', `Tasks restored; ${groupsText(names)} couldn't be saved: ${causeText(cause)}.${hasUndo ? DATA_WORDS.undoDiscards : ''}`, { undo: hasUndo, exportNow: true });
    }
    case 'failed':
      return result.stage === 'backup'
        ? outcome('error', `Couldn't save a safety backup first (${causeText(result.cause)}), so nothing was restored.`, { exportNow: true })
        : outcome('error', `Nothing was restored: ${causeText(result.cause)}.`);
    case 'refused':
      if (result.reason === 'stale-plan') return outcome('error', 'Your tasks changed meanwhile; the numbers are new.', { repreview: 'stale' });
      if (result.reason === 'changed') {
        const saved = isStr(result.backupId) ? ' A safety backup was saved; each try saves one, and only the newest 3 are kept.' : '';
        return outcome('error', `Your tasks changed meanwhile; the numbers are new.${saved}`, { repreview: 'changed' });
      }
      return outcome('error', reasonText(result.reason, result, 'restore'));
    default: return outcome('error', refusalText(result, 'restore'));
  }
}

/** The label a restore's toast names: `Before 1.3.7, Dec 20, 2026, 14:03` (from a backup record or a preview's `backup`). */
export const restoreLabel = (rec) => labelWhen(rec);

/**
 * The outcome of `io.undo`'s result (an import's or a restore's record, whose `kind` is `'import'` or `'restore'`): `Undone.`, `Undone. Changes made
 * elsewhere were kept.`, or an error sentence. A nested part that was skipped (the list from before can't be read) or that has an unknown status is
 * never a success: it names the safety backup instead.
 */
export function undoOutcome(result, kind) {
  if (!isObj(result) || !isStr(result.status)) throw fail('undoOutcome', 'result must be a result');
  const kept = Array.isArray(result.kept) && result.kept.length > 0;
  if ((result.status === 'written' || result.status === 'noop') && undoPartsUnsure(result)) {
    return outcome('error', kind === 'import' ? DATA_WORDS.undoUnsureImport : kind === 'restore' ? DATA_WORDS.undoUnsureRestore : DATA_WORDS.undoUnsure);
  }
  switch (result.status) {
    case 'written': return outcome('info', kept ? DATA_WORDS.undoneKept : DATA_WORDS.undone);
    case 'noop': return kept ? outcome('error', DATA_WORDS.undoNothing) : outcome('info', DATA_WORDS.undone);
    case 'partial': return outcome('error', `Partly undone: ${causeText(failedPartCause(result))}.`);
    case 'failed': return outcome('error', `Couldn't undo: ${causeText(failedPartCause(result))}.`);
    case 'refused': return outcome('error', reasonText(result.reason, result));
    default: return outcome('error', refusalText(result));
  }
}

const UNDO_PART_OK = Object.freeze(['written', 'noop']);

/** True when the tasks part or a group part of an Undo's result has a status that is not `written` or `noop` (skipped, or one this version doesn't know). */
function undoPartsUnsure(result) {
  const groups = isObj(result.groups) ? Object.values(result.groups) : [];
  return [result.tasks, ...groups].some((p) => isObj(p) && !UNDO_PART_OK.includes(p.status));
}

function failedPartCause(result) {
  if (isStr(result.cause)) return result.cause;
  const t = isObj(result.tasks) ? result.tasks : {};
  if (t.status === 'failed') return t.cause;
  const groups = isObj(result.groups) ? Object.values(result.groups) : [];
  return groups.find((g) => isObj(g) && g.status === 'failed')?.cause;
}

// ---------- export ----------

/** `Exported <name>` (F3's toast), with ` (without attachments)` when the file holds no stored files. */
export function exported(name, options = {}) {
  const o = isObj(options) ? options : {};
  const plain = o.withoutFiles === true || o.includeAttachments === false;
  return `Exported ${cutName(name)}${plain ? ' (without attachments)' : ''}`;
}

/** `Export failed: <cause>.` */
export const exportFailed = (cause) => `Export failed: ${causeText(cause)}.`;

/** The gaps dialog of an export: `{ title, paragraphs }`, or `null` when nothing was left out. `unreadable` are file names, `skipped` group keys. */
export function exportGaps(parts) {
  if (!isObj(parts)) throw fail('exportGaps', 'parts must be an object');
  const paragraphs = [];
  const names = Array.isArray(parts.unreadable) ? parts.unreadable : [];
  if (names.length > 0) paragraphs.push(`These files couldn't be read, so the export leaves them out: ${nameList(names)}.`);
  const skipped = (Array.isArray(parts.skipped) ? parts.skipped : []).filter((k) => groupName(k) !== null);
  if (skipped.length > 0) {
    paragraphs.push(`Your saved ${groupsText(skipped)} can't be read, so the export leaves them out. Use Export raw data in the notice to keep them.`);
  }
  return paragraphs.length === 0 ? null : Object.freeze({ title: DATA_WORDS.gapsTitle, paragraphs: Object.freeze(paragraphs) });
}

// ---------- the notices ----------

const act = (id, label) => Object.freeze({ id, label });
const A = DATA_WORDS.actions;
const view = (text, actions, dismissible) => Object.freeze({ text, actions: Object.freeze(actions), dismissible });
const DISMISS = act('dismiss', A.dismiss);

const times = (n) => (isCount(n) ? ` ${countOf(n, 'task')} changed since.` : '');

function copyFrom(shadowAt) {
  const w = backupWhen(shadowAt);
  return w === '' ? 'A copy is in Settings › Data.' : `A copy from ${w} is in Settings › Data.`;
}

function foreignView(n) {
  const manage = act('backups', A.manageBackups);
  const hasBackup = isStr(n.backupId);
  if (n.oneClickRestore === true && hasBackup) {
    return view(`An older tab replaced your tasks. The list shown before is saved as a backup.${times(n.changedSince)}`, [act('restore-foreign', A.restore), DISMISS], true);
  }
  if (n.source === 'memory') {
    return view(`An older tab replaced your tasks.${hasBackup ? ' The list shown before is saved as a backup.' : ''}${times(n.changedSince)}`, hasBackup ? [manage, DISMISS] : [DISMISS], true);
  }
  if (!hasBackup) return view(`An older version changed your tasks before this page opened. There was no earlier copy to keep.${times(n.changedSince)}`, [DISMISS], true);
  return view(`An older version changed your tasks before this page opened. ${copyFrom(n.shadowAt)}${times(n.changedSince)}`, [manage, DISMISS], true);
}

function markerView(n) {
  const when = backupWhen(n.markerAt);
  const head = when === '' ? 'Your tasks were changed by an older tab.' : `Your tasks were changed by an older tab on ${when}.`;
  if (!isStr(n.backupId)) return view(`${head}${times(n.changedSince)}`, [DISMISS], true);
  return view(`${head} ${copyFrom(n.shadowAt)}${times(n.changedSince)}`, [act('backups', A.manageBackups), DISMISS], true);
}

function readOnlyView(n) {
  if (n.why === 'schema-newer') {
    return view('A newer version of the app saved your tasks. Reload this page to update; until then nothing here is saved.', [act('reload', A.reload)], false);
  }
  if (n.why === 'first-load') {
    const hook = isObj(n.notice) ? n.notice : {};
    const cause = isStr(hook.cause) ? hook.cause : null;
    const text = cause === null
      ? "Couldn't save the safety backup the new version makes before its first change, so nothing can be changed."
      : `Couldn't save the safety backup the new version makes before its first change (${causeText(cause)}), so nothing can be changed.`;
    return view(text, [act('export', A.export), act('classic', A.classic)], false);
  }
  if (n.why === 'unreadable') {
    return view("Your saved tasks can't be read, so nothing was changed. The list is read-only.", [
      act('export-raw', A.exportRaw), act('backups', A.restoreBackup), act('import', A.importReplace),
    ], false);
  }
  return null;
}

function inlineView(n) {
  const count = isCount(n.count) ? n.count : 0;
  if (n.moving === true) return view(`Moving the files of ${countOf(count, 'task')} into storage…`, [], false);
  const causes = (Array.isArray(n.causes) ? n.causes : []).map(inlineCauseText);
  const unique = [...new Set(causes)];
  const tail = unique.length === 0 ? '' : `: ${unique.join(', ')}.`;
  const text = `${countOf(count, 'task')} ${count === 1 ? 'holds' : 'hold'} files that aren't in storage yet, so ${count === 1 ? 'it' : 'they'} can't be changed until the move succeeds${tail}`;
  return view(unique.length === 0 ? `${text}.` : text, [act('export', A.export), act('backups', A.manageBackups), act('storage', A.storage)], false);
}

/**
 * What the notices area draws for one of `store.state().notices`, as frozen `{ text, actions: [{ id, label }], dismissible }`, or `null` for a notice that is
 * not drawn (`foreign-unsaved`: the question is its surface; an unknown kind or `why`). `dismissible` is true when `actions` ends with `dismiss`. Words from
 * store data only (ids, counts, causes and times), never a stored value. `state` is the store's `state()`; no kind reads it today.
 */
export function noticeView(notice, state = {}) {
  if (!isObj(notice)) throw fail('noticeView', 'notice must be an object');
  if (state !== undefined && !isObj(state)) throw fail('noticeView', 'state must be an object');
  // the store's `backup-failed:<kind>` notices carry the backup's own `kind` in their data (it overwrites `kind`): that notice is known by its id
  const kind = isStr(notice.id) && notice.id.startsWith('backup-failed:') ? 'backup-failed' : notice.kind;
  switch (kind) {
    case 'read-only': return readOnlyView(notice);
    case 'inline': return inlineView(notice);
    case 'files': return view(`File storage isn't available (${causeText(notice.cause)}), so files can't be shown or added. Reload to try again.`, [DISMISS], true);
    case 'write-failed': {
      const actions = [act('export', A.exportNow)];
      if (notice.cause === 'full') actions.push(act('backups', A.manageBackups));
      actions.push(DISMISS);
      return view(`Couldn't save your last change: ${causeText(notice.cause)}. Nothing was changed.`, actions, true);
    }
    case 'backup-failed': return view(`Couldn't save a safety backup: ${causeText(notice.cause)}.`, [act('export', A.export), act('backups', A.manageBackups), DISMISS], true);
    case 'foreign': return foreignView(notice);
    case 'marker': return markerView(notice);
    case 'lock-wait': return view('Waiting for another tab of the app to finish…', [], false);
    default: return null;
  }
}

/** The notice of a saved group (`hw.mp_custom_themes_v1`, `mp.settings` or `mp.tiles`, or `themes`, `settings`, `tiles`) that can't be read; `null` for any other key. */
export function groupNoticeView(key) {
  const name = groupName(key);
  if (name === null) return null;
  return view(`Your saved ${name} can't be read, so changes to them aren't saved.`, [act('export-raw', A.exportRaw), act('reset-group', A.resetGroup)], false);
}

/** The question before a group's reset: `{ title, text, confirmLabel }`, or `null` for an unknown key. */
export function resetQuestion(key) {
  const name = groupName(key);
  return name === null ? null : Object.freeze({ title: DATA_WORDS.resetTitle(name), text: DATA_WORDS.resetText, confirmLabel: DATA_WORDS.resetConfirm });
}

/** The outcome of `store.resetGroup(key)`. */
export function resetOutcome(result, key) {
  if (!isObj(result) || !isStr(result.status)) throw fail('resetOutcome', 'result must be a result');
  const name = groupName(key) ?? 'data';
  if (result.status === 'written') return outcome('info', DATA_WORDS.resetDone(name), { closeDialog: true });
  if (result.status === 'failed' && result.stage === 'backup') return outcome('error', DATA_WORDS.resetNoBackup);
  if (result.status === 'refused' && result.reason === 'changed') {
    return outcome('error', `Your saved ${name} changed meanwhile, so nothing was reset. A safety backup was saved.`);
  }
  if (result.status === 'refused') return outcome('error', reasonText(result.reason, { ...result, key }, 'reset'));
  return outcome('error', refusalText(result, 'reset'));
}

/** The outcome of `store.deleteBackup(id)`: `deleted` (the row goes), `missing` (the list refreshes) or an error. */
export function deleteBackupOutcome(result) {
  if (!isObj(result) || !isStr(result.status)) throw fail('deleteBackupOutcome', 'result must be a result');
  if (result.status === 'deleted') return outcome('info', DATA_WORDS.backupDeleted, { closeDialog: true });
  if (result.status === 'missing') return outcome('info', DATA_WORDS.backupGone, { repreview: 'changed' });
  return outcome('error', refusalText(result, 'delete'));
}

/**
 * The outcome of `store.resolveForeign(answer)`: a success (`written`, `noop`) says nothing (`text` is `''`: the question closes when the state changes); a
 * refusal that means the question is stale (`not-pending`, `no-memory`, `unreadable`) closes it silently (`closeDialog`, no text); any other result is an
 * error sentence for the question.
 */
export function foreignAnswerOutcome(result) {
  if (!isObj(result) || !isStr(result.status)) throw fail('foreignAnswerOutcome', 'result must be a result');
  if (result.status === 'written' || result.status === 'noop') return outcome('info', '');
  if (result.status === 'refused' && (result.reason === 'not-pending' || result.reason === 'no-memory' || result.reason === 'unreadable')) {
    return outcome('info', '', { closeDialog: true });
  }
  return outcome('error', refusalText(result, 'answer'));
}

// ---------- storage ----------

/** `Used on this device: 12 MB of 1000 MB` from `storage.estimate()`'s result, or "Your browser doesn't say how much space is used." */
export function storageUsage(estimate) {
  if (!isObj(estimate) || estimate.status !== 'ok') return DATA_WORDS.storageUnknown;
  return `Used on this device: ${sizeOf(estimate.usage)} of ${sizeOf(estimate.quota)}`;
}

/** `{ text, canRequest }` for `storage.persisted()`'s result: granted, not granted (Request), unknown (Request) or "can't keep the site's data" (no Request). */
export function persistedText(result) {
  if (isObj(result) && result.status === 'ok') {
    return Object.freeze({ text: result.persisted === true ? DATA_WORDS.persistedGranted : DATA_WORDS.persistedNot, canRequest: result.persisted !== true });
  }
  if (isObj(result) && result.status === 'unavailable' && result.cause === 'missing') return Object.freeze({ text: DATA_WORDS.persistMissing, canRequest: false });
  return Object.freeze({ text: DATA_WORDS.persistedUnknown, canRequest: true });
}

/** `{ text, granted, canRequest }` for `storage.persist()`'s result, by status and cause. */
export function persistRequestText(result) {
  if (isObj(result) && result.status === 'ok') {
    return result.persisted === true
      ? Object.freeze({ text: DATA_WORDS.persistedGranted, granted: true, canRequest: false })
      : Object.freeze({ text: DATA_WORDS.persistNo, granted: false, canRequest: true });
  }
  if (isObj(result) && result.status === 'unavailable' && result.cause === 'missing') return Object.freeze({ text: DATA_WORDS.persistMissing, granted: false, canRequest: false });
  return Object.freeze({ text: DATA_WORDS.persistSilent, granted: false, canRequest: true });
}

// ---------- completed tasks ----------

/** The lines of the Completed tasks row: `{ count, held, shared }` (completed tasks that can be cleared, that hold unmoved files, that share an id). */
export function completedRow(parts) {
  if (!isObj(parts)) throw fail('completedRow', 'parts must be an object');
  const lines = [DATA_WORDS.completedRow(parts.count)];
  if (isCount(parts.held)) lines.push(`${num(parts.held)} stay: their files aren't in storage yet.`);
  if (isCount(parts.shared)) lines.push(`${num(parts.shared)} stay: they share an id with another task; the classic version can clear them.`);
  return lines;
}

/** The lines of the Past & dismissed events row (v1.4.0, item 16): `{ count, held, shared }` (events that can be cleared, that hold unmoved files, that share an id). */
export function eventsRow(parts) {
  if (!isObj(parts)) throw fail('eventsRow', 'parts must be an object');
  const lines = [DATA_WORDS.eventsRow(parts.count)];
  if (isCount(parts.held)) lines.push(`${num(parts.held)} kept: their files aren't in storage yet.`);
  if (isCount(parts.shared)) lines.push(`${num(parts.shared)} stay: they share an id with another item; the classic version can delete them.`);
  return lines;
}

// ---------- the preview copy ----------

/** `…is deleted automatically on Jan 19, 2027.` from `deleteAfter` (ms), or `… later.` when it has no date. */
function deletedOn(deleteAfter) {
  const date = localDate(deleteAfter);
  return date === '' ? 'later' : `on ${formatDate(date)}`;
}

/** The Data row's description of the copy. */
export function copyRow(deleteAfter) {
  return `Your copy from trying the new version at /next.html. It is deleted automatically ${deletedOn(deleteAfter)}.`;
}

/** The fourth paragraph of Welcome when a copy is present. */
export function welcomeCopyText(deleteAfter) {
  return `You also have a copy from trying the preview. It may hold tasks you added only there. It is deleted automatically ${deletedOn(deleteAfter)}.`;
}

/** The outcome of `copy.remove()`: `deleted`, `held` (close the preview tab first), or an error. */
export function copyDeleteOutcome(result) {
  if (!isObj(result) || !isStr(result.status)) throw fail('copyDeleteOutcome', 'result must be a result');
  if (result.status === 'deleted') return outcome('info', DATA_WORDS.copyDeleted, { closeDialog: true });
  if (result.status === 'refused' && result.reason === 'held') return outcome('error', DATA_WORDS.copyHeld);
  if (result.status === 'failed') return outcome('error', `The preview copy couldn't be deleted: ${causeText(result.cause)}.`);
  return outcome('error', `The preview copy couldn't be deleted. ${DATA_WORDS.unchanged}`);
}

/** The outcome of `copy.exportCopy()` when it is not an `ok`: an error sentence. */
export function copyExportOutcome(result) {
  if (!isObj(result) || !isStr(result.status)) throw fail('copyExportOutcome', 'result must be a result');
  if (result.status === 'refused' && result.reason === 'gone') return outcome('error', DATA_WORDS.copyGone);
  if (result.status === 'failed') return outcome('error', `Couldn't export the preview copy: ${causeText(result.cause)}.`);
  return outcome('error', "Couldn't export the preview copy.");
}

// ---------- the old-tab question ----------

/**
 * The texts of the old-tab question for `state().pendingForeign` (`{ source, cause }`): `{ title, text, putBack, keep, export }`; `putBack` is `false` for
 * `shadow` (there is no list of this page's own to put back). `null` for no question.
 */
export function foreignQuestion(pendingForeign) {
  if (pendingForeign === null || pendingForeign === undefined) return null;
  if (!isObj(pendingForeign)) throw fail('foreignQuestion', 'pendingForeign must be an object');
  const why = causeText(pendingForeign.cause);
  if (pendingForeign.source === 'shadow') {
    return Object.freeze({
      title: DATA_WORDS.foreignTitle,
      text: `An older version changed your tasks before this page opened, and no safety copy could be saved (${why}). ${DATA_WORDS.foreignShadowAsk}`,
      putBack: false,
    });
  }
  return Object.freeze({
    title: DATA_WORDS.foreignTitle,
    text: `Another tab running an older version just replaced your tasks, and no safety copy could be saved (${why}). ${DATA_WORDS.foreignAsk}`,
    putBack: true,
  });
}
