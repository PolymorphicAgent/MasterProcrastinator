// src/ui/list-model.js (v1.3.6, item 8; roadmap sections 4.4, 4.11 and 5): everything the list decides that needs no DOM. Pure: it imports `time.js` and
// `schema.js`'s `SORTS`, `FILTER_TYPES`, `PLACE_IDS_MAX`, `isEventOver` and `isPastEvent`, and `task-model.js`' `leadLabel` only, has no DOM, no storage, no clock of its own (the caller passes today and now), logs nothing and never writes. Every user string
// stays a string here: the list puts it in the page with `textContent` or as an attribute value. `now` is always the caller's (v1.4.0: `isPastEvent` is the one
// rule of "past").
//
//   WORDS                          every sentence the list shows (the exact strings; tests import them instead of copying)
//   cardKeys(views)                the keys of the cards, in order, all distinct (injective: a string id is escaped, a repeat gets `#<n>`, no id is `@<index>`)
//   compareDue(a, b)               the Due date sort's ascending order (v1.5.0 exports it for the calendar)
//   arrange(views, { query, sort, type, now, hold })  frozen { active, completed, past }: the query and the type filter all three, the sort orders Active only;
//                                  `hold(view)` keeps a task the user just checked off in Active (v1.4.1)
//   COMPLETE_HOLD_MS               how long a checked-off task stays in place (600)
//   dueLabel(view, today, now)     frozen { text, state } in F3's words; state is none, today, overdue or upcoming (an event's: eventLabel, state none); a task's
//                                  due time is shown, and with `now` a passed one makes it `overdue` on its day (v1.4.1)
//   eventLabel(view, today)        an event's `Sat, Dec 19 • 2:00 PM – 4:00 PM`, or `No date • set a date`
//   dateText(date, today)          v1.5.2: `Thu, Dec 24`, with `, <year>` when the year is not `today`'s (`eventLabel`'s rule)
//   cardModel(view, ctx)           the plain frozen data one card shows (no field holds a data URL)
//   sameModel(a, b)                two models equal field by field
//   storeReason(state)             the reason the STORE refuses every write, or null (closed or not loaded, read-only, pendingForeign)
//   blockedReason(view, state)     the first reason a card's controls that change it refuse, or null
//   editReason(view, { views, state })  blockedReason, else `repeatedEdit` for a repeated string id after its first occurrence, else `identicalTwinEdit`
//                                  for a view with no id and an exact twin (the store finds it by its JSON and would edit the first), else null
//   dragReason(view, ctx)          blockedReason, then no id, a repeated id, a query, a type filter, a sort
//   moveFacts(active, views, { query, sort, type, state, now })  v1.4.2: per view of the arranged Active section, null (completed, held or past) or frozen
//                                  { topReason, bottomReason, swapReason, insert }: why Move to top, Move to bottom and Swap refuse (null: they work) and whether
//                                  the card has an insert line. One notion of "unique" (no other view holds the id) serves the moves, the picker and the line
//   rescheduleReason(view, { views, state })  v1.5.2: why the item's date can't be changed by a drag or Move to date… (moveFacts' base reason), else null
//   insertPlace(ids, slot)         v1.4.2: the `place` a new item takes at an insert line: frozen { before, after } of ids (`before` cut at the first entry that is not a string)
//   repeatReasons(views)           per view: `repeatedId` (its id occurs more than once), `identicalTwin` (no string id and another view like it) or null
//   resultText(action, result, title)  the toast of a store result (item 21) or null
//   errorTextOf(result, action)    v1.4.4 (exported for tile-model.js): the error text of a refused, failed or missing result, or null
//   shortTitle(title), focusAfter(before, after, key), ACTIONS
//   selectReason(view, counts)     v1.4.3: why a card can't be selected (`selectNoId`, `selectRepeated`) or null; `counts` the draw's Map of id counts
//   selectRange(activeIds, anchor, id)  v1.4.3: the ids of a Shift+click's range in the arranged Active section, either direction, `null`s left out
//   bulkReasons({ count, events, tasks, inline, live, storeReason, query, sort, type })  v1.4.3: frozen { complete, move, color, delete }, each a reason or null
//   BULK_ACTIONS, bulkText(action, result)  v1.4.3: the toast of a bulk action's store result, frozen { text, kind, undo }, counting every class it skipped
//   bulkUndoText(action, result)   v1.4.3: the toast of a bulk action's Undo (`undoUpdates`, `undoMoves`, `undoRemoval`) or null
//
// cardModel's context is `{ key, today, now, moving, blocked, files, repeat, showCreated, held, move, select }`: `now` (ms, required: it decides over and past) `repeat` the view's entry of `repeatReasons` (absent: null; it is Delete's reason when
// nothing else blocks the card); `key` the card's key from `cardKeys` (absent: the key of the view alone), `today` a
// date, `moving` `store.state().inline.moving`, `blocked` the store's reason (`storeReason(store.state())`, a string, or null/absent) and `files` whether the
// file store is usable (absent: true; false makes every file reference and the icon read as unavailable, so the card shows its placeholders). The card's
// own reason is then `blocked`, else the item's (inline) reason, exactly as `blockedReason` gives it. `showCreated` (`true` shows the created line, anything else is
// off) and `held` (`true`: the card is held in Active after a check-off) are v1.4.1's. `move` (v1.4.2) is the view's entry of `moveFacts` (null or absent: the card is
// not live, so it has no move controls and no line). `select` (v1.4.3) is `{ on, selected, reason }`: the list's select mode, whether this card is in the selection and
// `selectReason`'s answer (null or absent: selectable); absent means select mode is off.
//
// It must never: build a RegExp from the query (the match is `String.prototype.includes`), key a plain object by an id or a key (a Map), hold a data URL in a
// model, or put a stored value in an error message (a TypeError names the function and the argument).

import {
  formatDate, formatShortDate, formatWeekdayDate, formatTime, formatTimeRange, isDate, isTime, relativeDue, dueState, daysBetween, instantOf, localDate, MONTH_NAMES_SHORT,
} from '../core/time.js';
import { SORTS, FILTER_TYPES, PLACE_IDS_MAX, isEventOver, isPastEvent } from '../core/schema.js';
import { leadLabel } from './task-model.js';

/** How long a task the user just checked off stays in Active before it moves to Completed (v1.4.1, R4). The write is never delayed. */
export const COMPLETE_HOLD_MS = 600;

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const hasStringId = (view) => typeof view.id === 'string' && view.id !== '';

// ---------- the words ----------

const READ_ONLY = Object.freeze({
  unreadable: "Your saved tasks can't be read, so nothing can be changed.",
  'schema-newer': 'A newer version of the app saved your tasks. Reload this page to update.',
  'first-load': "A safety backup couldn't be saved, so nothing can be changed.",
});

/** Clear's kept clause: `kept` items stayed because their files aren't in storage yet. */
const itemsOf = (n) => (n === 1 ? 'item' : 'items');
const sharedClause = (shared) => (shared > 0 ? `; ${shared} stay: they share an id with another item` : '');
const keptClause = (kept) => (kept > 0 ? `; ${kept} kept: their files aren't in storage yet` : '');

/**
 * Every sentence the list shows. A later version changes a sentence here and in no other place. A text that holds a title is a function of it.
 * `moving` is the marker's text (`Moving files…`); the reason a moving card gives is `movingReason`.
 */
export const WORDS = Object.freeze({
  // toasts of a written result (each with Undo)
  completed: (t) => `Completed “${t}”`,
  uncompleted: 'Moved back to Active',
  deleted: (t) => `Deleted “${t}”`,
  duplicated: (t) => `Duplicated “${t}”`,
  added: (t) => `Added “${t}”`,
  saved: (t) => `Saved “${t}”`,
  colorSet: 'Color set',
  moved: 'Moved',
  // Clear completed (v1.3.8, item 11): `kept` completed tasks stayed because their files aren't in storage yet
  cleared: (n, kept) => `Cleared ${n} completed ${n === 1 ? 'task' : 'tasks'}${keptClause(kept)}`,
  nothingToClear: 'Nothing to clear.',
  // the results of an Undo
  undoSome: 'Undone. Changes made elsewhere were kept.',
  // Changes on purpose in v1.4.0 (point 13, completed by FX10-5): a reason or result that can name an event says "item" (also undoBack, identicalTwin, inlineNoId, dragSearch, dragSort, identicalTwinEdit).
  undoChanged: 'Not undone: the item was changed in another tab.',
  undoMissing: 'Nothing to undo: the item was deleted elsewhere.',
  undoBack: 'Nothing to undo: the item is already back.',
  // errors of a result
  missing: 'That item was deleted in another tab.',
  readOnly: READ_ONLY,
  foreign: 'Another tab running an older version changed your tasks. Close it and reload this page.',
  reload: 'This page has stopped saving. Reload it.',
  // Changes on purpose in v1.3.8 (item 11): the Export of the Data tab exists, so these three point to it instead of the classic version.
  full: "Couldn't save: browser storage is full. Nothing was changed. Export your tasks (Ctrl+S) to keep a copy.",
  lockWait: "Couldn't save: another tab is busy. Try again in a moment.",
  stale: "Couldn't save: this tab couldn't read your latest tasks. Try again.",
  failed: "Couldn't save your change. Try again, or reload the page.",
  // the move controls and the insert line (v1.4.2, item 4); the bar's texts keep their glyphs, the menu's do not (a screen reader would say "upwards arrow")
  moveTop: '↑ Move to top',
  swap: '⇄ Swap with…',
  menuMoveTop: 'Move to top',
  menuMoveBottom: 'Move to bottom',
  menuSwap: 'Swap with…',
  moveTopLabel: (t) => `Move to top: ${t}`,
  swapLabel: (t) => `Swap with… for ${t}`,
  swapMenu: (t) => `Swap “${t}” with…`,
  swapHeading: 'Swap position with…',
  swapHint: (n, isEvent) => (isEvent === true ? `#${n} · event` : `#${n}`),
  swapNotActive: "That item isn't active any more, so nothing was swapped.",
  movedTop: (t) => `Moved “${t}” to the top`,
  movedBottom: (t) => `Moved “${t}” to the bottom`,
  swapped: (a, b) => `Swapped “${a}” and “${b}”`,
  moveInline: "This item's files aren't in storage yet, so it can't be moved.",
  moveNoId: "This item can't be moved until it has been changed once here (complete it or set a color).",
  moveRepeated: "This item shares its id with another one, so it can't be moved here.",
  moveSearch: 'Clear the search to move items.',
  moveFilter: 'Choose All types to move items.',
  moveSort: 'Choose Manual order to move items.',
  atTop: 'Already at the top.',
  atBottom: 'Already at the bottom.',
  swapAlone: "There's nothing to swap it with.",
  insertHere: '＋ New task here',
  insertLabel: (t) => `New task here: after ${t}`,
  // another day: Move to date… and the calendar's drag (v1.5.2, item 2); `d` is `dateText`'s
  rescheduled: (t, d) => `Moved “${t}” to ${d}`,
  dateChanged: "That item's date has changed since, so it wasn't moved. Try again.",
  menuMoveDate: 'Move to date…',
  moveDateTitle: (t) => `Move “${t}” to a date`,
  moveDateField: 'Date',
  moveDateConfirm: 'Move',
  moveDateNeeded: 'Choose a date.',
  datePending: 'That item is still being moved. Try again in a moment.',
  // why a card's controls refuse
  inline: "This item's files aren't in storage yet, so it can't be changed. You can still delete it.",
  movingReason: "This item's files are being moved into storage. Try again in a moment.",
  noId: "This item can't be dragged until it has been changed once here (complete it or set a color).",
  repeatedId: "This item shares its id with another one, so it can't be dragged or deleted here. Open the classic version to delete it.",
  identicalTwin: "This item has no id and another one is exactly like it, so it can't be deleted here. Open the classic version to delete it.",
  inlineNoId: "This item's files aren't in storage yet, and it has no id, so it can't be deleted here. Open the classic version to delete it.",
  dragSearch: 'Clear the search to drag items.',
  dragSort: 'Choose Manual order to drag items.',
  dragFilter: 'Choose All types to drag items.',
  repeatedEdit: "This item shares its id with an earlier one, so it can't be changed here. Open the classic version to change it.",
  identicalTwinEdit: "This item has no id and another one is exactly like it, so it can't be changed here. Open the classic version to change it.",
  // the dialog's file failures (v1.3.7)
  filesDown: "File storage isn't available right now, so files can't be added.",
  fileNotStored: "Couldn't store the chosen file, so nothing was saved. Your tasks are safe.",
  fileFull: "Couldn't store the chosen file: storage is full. Nothing was saved. Settings › Data shows what uses the space.",
  // a saved icon whose file is gone or can't be read just now (v1.4.4, item 6)
  iconGone: "That icon's file is no longer stored. Choose another icon, or save without one.",
  iconNotRead: "That icon's file can't be read right now. Try again in a moment.",
  unreadableList: "Your saved tasks can't be read, so none are shown. Nothing has been changed.",
  // the marker of a card whose files never moved into storage, and the delete question that card asks
  notStored: 'Files not in storage yet',
  moving: 'Moving files…',
  inlineDeleteTitle: 'Delete this item?',
  inlineDelete: "This item holds files that couldn't be moved into storage. Deleting it deletes them too, for good once the Undo is gone. To keep a copy, export your tasks first.",
  inlineDeleteConfirm: 'Delete',
  inlineDeleteCancel: 'Keep',
  // the card and its menu
  untitled: '(Untitled)',
  fileName: 'file',
  unavailable: '(unavailable)',
  dragHandle: 'Drag to reorder',
  markComplete: (t) => `Mark complete: ${t}`,
  moreActions: (t) => `More actions for ${t}`,
  menuDuplicate: 'Duplicate',
  menuSetColor: 'Set color…',
  menuDelete: 'Delete',
  edit: 'Edit',
  editLabel: (t) => `Edit ${t}`,
  undo: 'Undo',
  // events (v1.4.0, item 6): the card, its two buttons, the toasts, the Past section
  dismissed: (t) => `Dismissed “${t}”`,
  restored: (t) => `Restored “${t}”`,
  clearedEvents: (n, kept, shared = 0) => `Cleared ${n} past or dismissed ${n === 1 ? 'event' : 'events'}${keptClause(kept)}${sharedClause(shared)}`,
  dismiss: '✕ Dismiss',
  dismissLabel: (t) => `Dismiss ${t}`,
  restore: '↺ Restore',
  restoreLabel: (t) => `Restore ${t}`,
  eventTag: 'Event',
  pastTag: 'Past event',
  dismissedTag: 'Dismissed',
  eventMark: "Events aren't completed. Dismiss them or let them pass.",
  noDate: 'No date',
  setDate: 'set a date',
  // the due time, the completed and created lines, the reminders (v1.4.1, item 3)
  overdueNow: 'overdue',
  completedOn: (d) => `completed ${d}`,
  completedUnknown: 'completed (date unknown)',
  createdOn: (d) => `created ${d}`,
  createdUnknown: 'created (date unknown)',
  reminders: (labels) => `Reminders: ${labels.join(', ')}`,
  location: (l) => `📍 ${l}`,
  pastSummary: (n) => `Past & dismissed events (${n})`,
  emptyPast: 'No past or dismissed events.',
  activeLabel: 'Active tasks and events',
  pastLabel: 'Past and dismissed events',
  // select mode and the bulk bar (v1.4.3, items 6 and 11): each visible label is contained in its name (WCAG 2.5.3, the glyph set aside)
  selectButton: '☑ Select',
  selectLabel: 'Select items',
  menuSelect: 'Select items',
  menuSelectExit: 'Exit select mode',
  menuSelectHint: 'multi-select',
  selectBox: (t) => `Select ${t}`,
  selectNoId: "This item can't be selected until it has been changed once here (complete it or set a color).",
  selectRepeated: "This item shares its id with another one, so it can't be selected here.",
  selectedCount: (n) => `${n} selected`,
  bulkComplete: '✓ Complete',
  bulkCompleteLabel: 'Complete selected tasks',
  bulkMove: 'Move ▾',
  bulkMoveLabel: 'Move selected items',
  bulkColor: '● Set color ▾',
  bulkColorLabel: 'Set color for selected items',
  bulkDelete: 'Delete',
  bulkDeleteLabel: 'Delete selected items',
  bulkCancel: 'Cancel',
  bulkCancelLabel: 'Cancel select mode',
  bulkEventsNote: 'Complete leaves events alone.',
  selectFirst: 'Select at least one item first.',
  bulkOnlyEvents: 'Only events are selected, and Complete leaves events alone.',
  bulkMoveMenu: (n) => `Move ${n} selected ${itemsOf(n)}`,
  bulkToTop: 'To top',
  bulkToBottom: 'To bottom of Active',
  bulkColorMenu: (n) => `Set color for ${n} ${itemsOf(n)}`,
  bulkDeleteTitle: (n) => `Delete ${n} selected ${itemsOf(n)}?`,
  bulkDeleteText: (k) => `They leave the list now; Undo in the next message brings them back.${k > 0 ? ` ${k} ${itemsOf(k)} whose files aren't in storage yet ${k === 1 ? 'stays' : 'stay'}: delete those one at a time.` : ''}`,
  bulkOnlyInline: "Only items whose files aren't in storage yet are selected: delete those one at a time.",
  bulkNoneActive: 'Only completed or past items are selected, and Move works in Active.',
  bulkNoneLeft: 'Nothing was changed: no selected item is shown any more.',
  bulkDeleteConfirm: 'Delete',
  bulkDeleteCancel: 'Keep',
  bulkUndoNone: 'Nothing was undone: the items were changed or deleted in another tab.',
  bulkUndoBack: 'Nothing to undo: the items are already back.',
  // the toast of a bulk action: its lead (`n` written) and one clause per class that is not empty (each a count of distinct ids)
  bulkCompleted: (n) => `${n} completed`,
  bulkColored: (n) => `Color set for ${n} ${itemsOf(n)}`,
  bulkMovedTop: (n) => `${n} moved to the top`,
  bulkMovedBottom: (n) => `${n} moved to the bottom`,
  bulkDeleted: (n) => `${n} deleted`,
  bulkSkippedInline: (k) => `${k} skipped: files not in storage yet`,
  bulkEventsLeft: (e) => `${e} ${e === 1 ? 'event' : 'events'} left alone`,
  bulkNotActive: (c) => `${c} not active`,
  bulkAlreadyCompleted: (a) => `${a} already completed`,
  bulkAlreadyColor: (a) => `${a} already that color`,
  bulkSkippedShared: (s) => `${s} skipped: shared id`,
  bulkGone: (m) => `${m} deleted in another tab`,
  // the empty sections
  emptyActive: 'Nothing here. Suspiciously productive.',
  emptyCompleted: 'Nothing completed yet.',
  noMatches: 'No matches.',
});

/** The text for a stored `why` of a read-only store (an own-property lookup: `constructor` is not a reason), the generic failure for an unknown one. */
export function readOnlyText(why) {
  return typeof why === 'string' && Object.hasOwn(READ_ONLY, why) ? READ_ONLY[why] : WORDS.failed;
}

// ---------- keys ----------

/**
 * The keys of the cards of `views`, in order, all distinct (injective): a view with a string id has that id with every `\`, `#` and `@` escaped by a
 * `\`, plus `#<n>` for its n-th occurrence from 2 on; a view without a string id has `@<index>` (its place in the stored list, else its place in `views`).
 * An ordinary `t_...` id is its own key. A `Map` counts the occurrences: an id such as `__proto__` is a plain key.
 */
export function cardKeys(views) {
  if (!Array.isArray(views)) throw fail('cardKeys', 'views must be an array');
  const seen = new Map();
  return views.map((view, i) => {
    if (!isObj(view)) throw fail('cardKeys', 'every view must be an object');
    if (!hasStringId(view)) return `@${Number.isInteger(view.index) ? view.index : i}`;
    const base = view.id.replace(/[\\#@]/g, '\\$&');
    const n = (seen.get(view.id) ?? 0) + 1;
    seen.set(view.id, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

// ---------- shown text, filter and sort ----------

/** The title a card shows: the view's own, or `(Untitled)` for an empty one (classic's R10). */
export function shownTitle(view) {
  return typeof view.title === 'string' && view.title !== '' ? view.title : WORDS.untitled;
}

const isEvent = (view) => view.kind === 'event';

// The location is searched for an event only: a task's stored `location` is never shown, so it is never matched (v1.4.0, item 6).
const matches = (view, needle) => needle === '' || shownTitle(view).toLowerCase().includes(needle)
  || (typeof view.description === 'string' && view.description.toLowerCase().includes(needle))
  || (isEvent(view) && typeof view.location === 'string' && view.location.toLowerCase().includes(needle));

/**
 * The due sorts' comparison (`sign` 1 soonest first, -1 latest first). Undated last in both directions. Within one date a view with a time comes before a
 * date-only one (an item with only a date is due at the end of its day), timed ones by `dueTime`; `-1` reverses the whole order (date-only first, then the
 * times descending). An equal date and time (or both date-only) is 0: stored order. An event counts by its start time.
 */
const byDue = (sign) => (a, b) => {
  const ua = a.due === '';
  const ub = b.due === '';
  if (ua || ub) return ua === ub ? 0 : ua ? 1 : -1; // undated last in both directions
  if (a.due !== b.due) return (a.due < b.due ? -1 : 1) * sign;
  const ta = isTime(a.dueTime);
  const tb = isTime(b.dueTime);
  if (ta !== tb) return (ta ? -1 : 1) * sign;
  if (!ta || a.dueTime === b.dueTime) return 0;
  return (a.dueTime < b.dueTime ? -1 : 1) * sign;
};

/**
 * The ascending due order of the Due date sort: soonest first, undated last, within one date timed ones by `dueTime` before date-only ones, equal ones 0
 * (stored order, the sort being stable). v1.5.0 exports it: the calendar's days and overdue note use it too, so the two agree.
 */
export const compareDue = byDue(1);

/**
 * The views to draw, in three sections. `now` (ms, the caller's clock; a finite number) decides which events are past: a view goes to `past` when
 * `isPastEvent(view, now)`, else to `completed` when it is completed (unless `hold(view)` is true for a task: v1.4.1's hold keeps a task the user just checked
 * off in Active, ordered as any Active view; `hold` is an optional function, an event is never held), else to `active`. The `query` (trimmed; empty matches everything) is looked
 * for in the shown title, the description and an event's location, lower-cased, with `includes`; the `type` (`all`, `tasks`: views whose kind is not
 * `event`, `events`: events) filters; both filter all three sections. The `sort` (`manual`, `dueAsc`, `dueDesc`, `title`) orders Active only, with
 * ties in stored order and every undated view last in both due sorts (events and tasks interleave by `due`); Completed and Past keep stored order.
 * Frozen `{ active, completed, past }` arrays of the views (the views themselves are not copied).
 */
export function arrange(views, { query = '', sort = 'manual', type = 'all', now, hold } = {}) {
  if (!Array.isArray(views)) throw fail('arrange', 'views must be an array');
  if (typeof query !== 'string') throw fail('arrange', 'query must be a string');
  if (!SORTS.includes(sort)) throw fail('arrange', 'sort must be one of the four sorts');
  if (typeof type !== 'string' || !FILTER_TYPES.includes(type)) throw fail('arrange', 'type must be one of the three types');
  if (typeof now !== 'number' || !Number.isFinite(now)) throw fail('arrange', 'now must be a finite number');
  if (hold !== undefined && typeof hold !== 'function') throw fail('arrange', 'hold must be a function');
  const needle = query.trim().toLowerCase();
  const active = [];
  const completed = [];
  const past = [];
  for (const view of views) {
    if (type === 'tasks' && isEvent(view)) continue;
    if (type === 'events' && !isEvent(view)) continue;
    if (!matches(view, needle)) continue;
    if (isPastEvent(view, now)) past.push(view);
    else (view.completed === true && !(hold !== undefined && !isEvent(view) && hold(view) === true) ? completed : active).push(view);
  }
  if (sort === 'dueAsc') active.sort(compareDue);
  else if (sort === 'dueDesc') active.sort(byDue(-1));
  else if (sort === 'title') {
    const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    active.sort((a, b) => collator.compare(shownTitle(a), shownTitle(b)));
  }
  return Object.freeze({ active: Object.freeze(active), completed: Object.freeze(completed), past: Object.freeze(past) });
}

// ---------- the due label ----------

/**
 * F3's due label as `{ text, state }`. A task shows its due time after its date when it has a date and a valid `dueTime` (` 2:00 PM`; a time with no date is
 * stale and never shown): `No date` (state `none`) for a view without a date; a completed view's date and time (`none`); due today `Today 2:00 PM • due today`
 * (`today`), or `Today 8:30 AM • overdue` (`overdue`) when `now` is given and the task's due instant (`instantOf`) is `<= now`; otherwise
 * `<date> <time> • <relative>` (`overdue` or `upcoming`). A date-only task stays `due today` until the day ends. `now` is optional (a finite number when given,
 * else a TypeError; absent means no passed rule). An event has its own label (`eventLabel`). `today` is a date, `YYYY-MM-DD`.
 */
export function dueLabel(view, today, now) {
  if (!isObj(view)) throw fail('dueLabel', 'view must be an object');
  if (!isDate(today)) throw fail('dueLabel', 'today must be a date');
  if (now !== undefined && (typeof now !== 'number' || !Number.isFinite(now))) throw fail('dueLabel', 'now must be a finite number');
  if (isEvent(view)) return eventLabel(view, today);
  if (!isDate(view.due)) return Object.freeze({ text: WORDS.noDate, state: 'none' });
  const timed = isTime(view.dueTime);
  const t = timed ? ` ${formatTime(view.dueTime)}` : '';
  if (view.completed === true) return Object.freeze({ text: `${formatDate(view.due)}${t}`, state: 'none' });
  if (daysBetween(today, view.due) === 0) {
    const passed = now !== undefined && timed && instantOf(view.due, view.dueTime) <= now;
    return Object.freeze(passed ? { text: `Today${t} • ${WORDS.overdueNow}`, state: 'overdue' } : { text: `Today${t} • ${relativeDue(view.due, today)}`, state: 'today' });
  }
  return Object.freeze({ text: `${formatDate(view.due)}${t} • ${relativeDue(view.due, today)}`, state: dueState(view.due, today) });
}

/**
 * An event's label as `{ text, state }`, state always `none` (no overdue or today colour, no relative text: F3): `Sat, Dec 19` (`, <year>` when the year is not
 * `today`'s), then ` • ` and `formatTimeRange(dueTime, endTime)` when there is a start time (the times as given: an overnight range shows as stored). An
 * undated event is `No date • set a date`. `today` is a date.
 */
export function eventLabel(view, today) {
  if (!isObj(view)) throw fail('eventLabel', 'view must be an object');
  if (!isDate(today)) throw fail('eventLabel', 'today must be a date');
  if (!isDate(view.due)) return Object.freeze({ text: `${WORDS.noDate} • ${WORDS.setDate}`, state: 'none' });
  const times = isTime(view.dueTime) ? ` • ${formatTimeRange(view.dueTime, view.endTime)}` : '';
  return Object.freeze({ text: `${dateText(view.due, today)}${times}`, state: 'none' });
}

/** `Thu, Dec 24`, with `, <year>` when the year is not `today`'s (v1.5.2: an event's label and the moved toast share it). Both are dates, `YYYY-MM-DD`. */
export function dateText(date, today) {
  if (!isDate(date)) throw fail('dateText', 'date must be a date');
  if (!isDate(today)) throw fail('dateText', 'today must be a date');
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : `, ${Number(date.slice(0, 4))}`;
  return `${formatWeekdayDate(date)}${year}`;
}

// ---------- why a control refuses ----------

/**
 * The reason the store refuses every write (the first that applies), or null: it is closed or not loaded (`reload`), read-only (`readOnly[why]`), or has
 * a foreign write pending (`foreign`). `state` is `store.state()`.
 */
export function storeReason(state) {
  if (!isObj(state)) throw fail('storeReason', 'state must be an object');
  if (state.phase === 'closed' || state.phase === 'new' || state.phase === 'loading') return WORDS.reload;
  if (state.readOnly !== null && state.readOnly !== undefined) return readOnlyText(state.readOnly);
  if (isObj(state.pendingForeign)) return WORDS.foreign;
  return null;
}

/** The reason an item's own data refuses a change: unmoved inline data (`movingReason` while the move runs), else null. */
function inlineReason(view, moving) {
  if (view.holdsInline !== true) return null;
  if (moving === true) return WORDS.movingReason;
  return hasStringId(view) ? WORDS.inline : WORDS.inlineNoId;
}

/** The first reason a card's controls that change it refuse: the store's (`storeReason`), else the item's (inline), else null. */
export function blockedReason(view, state) {
  if (!isObj(view)) throw fail('blockedReason', 'view must be an object');
  const store = storeReason(state);
  if (store !== null) return store;
  return inlineReason(view, isObj(state.inline) && state.inline.moving === true);
}

/**
 * Why a card can't be dragged: `blockedReason`, then no string id (`noId`), then a repeated id that is not the first occurrence in `views` (`repeatedId`:
 * every action resolves the first item with that id), then a query (`dragSearch`), then a type other than `all` (`dragFilter`, v1.4.0), then a sort other
 * than manual (`dragSort`); else null. An event is draggable in Active as a task is.
 */
export function dragReason(view, { views, query = '', sort = 'manual', type = 'all', state } = {}) {
  const blocked = blockedReason(view, state);
  if (blocked !== null) return blocked;
  if (!hasStringId(view)) return WORDS.noId;
  if (!Array.isArray(views)) throw fail('dragReason', 'views must be an array');
  const first = views.find((v) => isObj(v) && v.id === view.id);
  if (first !== undefined && first !== view && !(Number.isInteger(first.index) && first.index === view.index)) return WORDS.repeatedId;
  if (typeof query === 'string' && query.trim() !== '') return WORDS.dragSearch;
  if (type !== 'all') return WORDS.dragFilter;
  if (sort !== 'manual') return WORDS.dragSort;
  return null;
}

/**
 * Why Edit opens the read-only dialog: `blockedReason`, then a string id that is not its first occurrence in `views` (`repeatedEdit`: every action
 * resolves the first item with that id), then (v1.3.7, FX7-4) `identicalTwinEdit` for a view without an id that another id-less view is exactly like
 * (the store finds it by its JSON and would change the first of them, as Delete refuses it), else null (an id-less view with no twin is editable: the store
 * finds it by its JSON). `views` is the fresh views.
 */
export function editReason(view, { views, state } = {}) {
  const blocked = blockedReason(view, state);
  if (blocked !== null) return blocked;
  if (!Array.isArray(views)) throw fail('editReason', 'views must be an array');
  if (!hasStringId(view)) {
    const at = views.findIndex((v) => v === view || (isObj(v) && Number.isInteger(v.index) && v.index === view.index));
    return at >= 0 && repeatReasons(views)[at] === WORDS.identicalTwin ? WORDS.identicalTwinEdit : null;
  }
  const first = views.find((v) => isObj(v) && v.id === view.id);
  if (first !== undefined && first !== view && !(Number.isInteger(first.index) && first.index === view.index)) return WORDS.repeatedEdit;
  return null;
}

/**
 * Per view, why Delete refuses it for lack of a target of its own: `WORDS.repeatedId` when its string id occurs on more than one view (an Undo cannot put the
 * removed item back beside a twin that holds the id), `WORDS.identicalTwin` when it has no string id and another view without one is exactly like it (the store
 * finds such an item by its JSON), else null. Pure.
 */
export function repeatReasons(views) {
  if (!Array.isArray(views)) throw fail('repeatReasons', 'views must be an array');
  const count = new Map();
  const group = views.map((view) => {
    if (!isObj(view)) return null;
    let g;
    if (typeof view.id === 'string') g = `i${view.id}`;
    else {
      try {
        g = `j${JSON.stringify({ ...view, index: null })}`;
      } catch {
        return null;
      }
    }
    count.set(g, (count.get(g) ?? 0) + 1);
    return g;
  });
  return group.map((g, i) => {
    if (g === null || count.get(g) < 2) return null;
    return typeof views[i].id === 'string' ? WORDS.repeatedId : WORDS.identicalTwin;
  });
}

// ---------- the move controls and the insert line (v1.4.2) ----------

/**
 * The reason an item can't be moved whatever the view: `blockedReason` (its `inline` and `inlineNoId` read `moveInline`; `movingReason` and the store's
 * reasons as they are), no string id (`moveNoId`), an id that is not `unique` (`moveRepeated`: the store would act on the first), else null. Shared by
 * `moveFacts` and `rescheduleReason` (v1.5.2).
 */
function itemMoveReason(view, state, unique) {
  const blocked = blockedReason(view, state);
  if (blocked === WORDS.inline || blocked === WORDS.inlineNoId) return WORDS.moveInline;
  if (blocked !== null) return blocked;
  if (!hasStringId(view)) return WORDS.moveNoId;
  return unique ? null : WORDS.moveRepeated;
}

/**
 * Why an item's date can't be changed by a drag or Move to date… (v1.5.2, item 2): `itemMoveReason`, an id held by more than one of `views` refusing either
 * twin. Search, type filter and sort never refuse a date, and Delete's reasons do not apply. `views` are the fresh views, `state` `store.state()`.
 */
export function rescheduleReason(view, { views, state } = {}) {
  if (!isObj(view)) throw fail('rescheduleReason', 'view must be an object');
  if (!Array.isArray(views)) throw fail('rescheduleReason', 'views must be an array');
  if (!isObj(state)) throw fail('rescheduleReason', 'state must be an object');
  const held = hasStringId(view) ? views.filter((v) => isObj(v) && v.id === view.id).length : 0;
  return itemMoveReason(view, state, held <= 1);
}

/**
 * Why the move controls and the insert line of the cards of `active` (the arranged Active section, held views included) refuse. `views` are all the views
 * (a repeated id is counted over them; a `Map` counts once, so it is O(n)). Frozen array, one entry per view of `active`: `null` for a view that is completed
 * (a held card is) or past (when `now` is given), else frozen `{ topReason, bottomReason, swapReason, insert }`. The base reason, the first that applies:
 * `blockedReason` (its `inline` and `inlineNoId` read `moveInline`; `movingReason` and the store's reasons as they are), no string id (`moveNoId`), a repeated
 * id, either occurrence (`moveRepeated`: the store acts on the first), a query (`moveSearch`), a type other than `all` (`moveFilter`), a sort other than
 * manual (`moveSort`). `topReason` is the base, else `atTop` for the first entry of `active`; `bottomReason` the base, else `atBottom` for its last; `swapReason`
 * the base, else `swapAlone` when no other entry is live. `insert` is true in Manual order with no search and All types for a unique view, blocked or inline
 * or not (a new item touches neither neighbour).
 */
export function moveFacts(active, views, { query = '', sort = 'manual', type = 'all', state, now } = {}) {
  if (!Array.isArray(active)) throw fail('moveFacts', 'active must be an array');
  if (!Array.isArray(views)) throw fail('moveFacts', 'views must be an array');
  if (!isObj(state)) throw fail('moveFacts', 'state must be an object');
  if (now !== undefined && (typeof now !== 'number' || !Number.isFinite(now))) throw fail('moveFacts', 'now must be a finite number');
  const counts = new Map();
  for (const v of views) {
    if (isObj(v) && hasStringId(v)) counts.set(v.id, (counts.get(v.id) ?? 0) + 1);
  }
  const live = active.map((v) => isObj(v) && v.completed !== true && !(now !== undefined && isPastEvent(v, now)));
  const liveCount = live.reduce((n, on) => n + (on ? 1 : 0), 0);
  const searching = typeof query === 'string' && query.trim() !== '';
  const manual = !searching && type === 'all' && sort === 'manual';
  return Object.freeze(active.map((view, i) => {
    if (!live[i]) return null;
    const unique = hasStringId(view) && counts.get(view.id) === 1;
    let base = itemMoveReason(view, state, unique);
    if (base === null && searching) base = WORDS.moveSearch;
    if (base === null && type !== 'all') base = WORDS.moveFilter;
    if (base === null && sort !== 'manual') base = WORDS.moveSort;
    return Object.freeze({
      topReason: base ?? (i === 0 ? WORDS.atTop : null),
      bottomReason: base ?? (i === active.length - 1 ? WORDS.atBottom : null),
      swapReason: base ?? (liveCount < 2 ? WORDS.swapAlone : null),
      insert: manual && unique,
    });
  }));
}

/**
 * The `place` of a new item at the insert line before slot `slot` of the Active section (`moveItem`'s and `addItem`'s `before` and `after`), as frozen
 * `{ before, after }`. `ids` are the section's ids in order, `null` (or any non-string) for a view that is not unique; `slot` is an integer from 0 to their count.
 * `after` is the string ids before `slot`, nearest first (as a drop's); `before` the ids from `slot` on, nearest first, up to the first entry that is not a string
 * (an id-less or repeated card can't be named, so the item then lands right after the line's own card, not before a card beyond it). Each holds at most `PLACE_IDS_MAX`.
 */
export function insertPlace(ids, slot) {
  if (!Array.isArray(ids)) throw fail('insertPlace', 'ids must be an array');
  if (!Number.isInteger(slot) || slot < 0 || slot > ids.length) throw fail('insertPlace', 'slot must be an integer from 0 to the count of ids');
  const before = [];
  for (let i = slot; i < ids.length && before.length < PLACE_IDS_MAX && typeof ids[i] === 'string'; i++) before.push(ids[i]);
  const after = [];
  for (let i = slot - 1; i >= 0 && after.length < PLACE_IDS_MAX; i--) {
    if (typeof ids[i] === 'string') after.push(ids[i]);
  }
  return Object.freeze({ before: Object.freeze(before), after: Object.freeze(after) });
}

// ---------- select mode and the bulk bar (v1.4.3) ----------

/**
 * Why a card can't be selected: `selectNoId` for a view without a string id (the selection is held by id, never by place), `selectRepeated` when `counts` (the
 * draw's `Map` of id counts, computed once as `moveFacts` does) holds its id more than once (either twin), else null. A card that holds inline data is selectable
 * (the bulk actions skip it and count it).
 */
export function selectReason(view, counts) {
  if (!isObj(view)) throw fail('selectReason', 'view must be an object');
  if (!(counts instanceof Map)) throw fail('selectReason', 'counts must be a Map');
  if (!hasStringId(view)) return WORDS.selectNoId;
  return (counts.get(view.id) ?? 0) > 1 ? WORDS.selectRepeated : null;
}

/**
 * The ids of a Shift+click's range: those of `activeIds` (the arranged Active section's ids in order, `null` for a card that can't be selected) from `anchor` to
 * `id` inclusive, in either direction, with the `null`s left out, as an array in the section's order. `[]` when either is not a string in `activeIds`.
 */
export function selectRange(activeIds, anchor, id) {
  if (!Array.isArray(activeIds)) throw fail('selectRange', 'activeIds must be an array');
  if (typeof anchor !== 'string' || typeof id !== 'string') return [];
  const a = activeIds.indexOf(anchor);
  const b = activeIds.indexOf(id);
  if (a < 0 || b < 0) return [];
  return activeIds.slice(Math.min(a, b), Math.max(a, b) + 1).filter((x) => typeof x === 'string');
}

const isCount = (n) => Number.isSafeInteger(n) && n >= 0;

/**
 * Why each of the bulk bar's four buttons refuses, as frozen `{ complete, move, color, delete }`, each a reason or null: the first that applies is the store's
 * (`storeReason`, a string or null), then `selectFirst` when `count` is 0, then Complete `bulkOnlyEvents` when `tasks` is 0, Move `moveSearch`, `moveFilter`,
 * `moveSort` (v1.4.2's words and order, unless the list is manual, unfiltered and not searched) and then `bulkNoneActive` when `live` is 0, Delete `bulkOnlyInline`
 * when every selected item is inline (`inline` equals `count`). These are the UI's facts at the draw: the store's classes still decide, and the toast counts what
 * happened. `count`, `events`, `tasks`, `inline` and `live` are counts of the selection.
 */
export function bulkReasons(facts) {
  if (!isObj(facts)) throw fail('bulkReasons', 'facts must be an object');
  const { count: selected, events, tasks, inline, live, storeReason: store = null, query = '', sort = 'manual', type = 'all' } = facts;
  for (const [name, n] of [['count', selected], ['events', events], ['tasks', tasks], ['inline', inline], ['live', live]]) {
    if (!isCount(n)) throw fail('bulkReasons', `${name} must be a non-negative integer`);
  }
  if (store !== null && typeof store !== 'string') throw fail('bulkReasons', 'storeReason must be a string or null');
  const base = store ?? (selected === 0 ? WORDS.selectFirst : null);
  let move = base;
  if (move === null) {
    if (typeof query === 'string' && query.trim() !== '') move = WORDS.moveSearch;
    else if (type !== 'all') move = WORDS.moveFilter;
    else if (sort !== 'manual') move = WORDS.moveSort;
    else if (live === 0) move = WORDS.bulkNoneActive;
  }
  return Object.freeze({
    complete: base ?? (tasks === 0 ? WORDS.bulkOnlyEvents : null),
    move,
    color: base,
    delete: base ?? (inline === selected ? WORDS.bulkOnlyInline : null),
  });
}

// ---------- the model of one card ----------

const sameAttachments = (a, b) => a.length === b.length && a.every((x, i) => x.name === b[i].name && x.fileId === b[i].fileId && x.inline === b[i].inline);

/** An event's date badge: the month in capitals and the day without a leading zero; `---` and `?` for no date. */
function badgeOf(due) {
  if (!isDate(due)) return Object.freeze({ month: '---', day: '?' });
  return Object.freeze({ month: MONTH_NAMES_SHORT[Number(due.slice(5, 7)) - 1].toUpperCase(), day: String(Number(due.slice(8, 10))) });
}

/** `Dec 2`, with `, <year>` when the year is not `today`'s (as `eventLabel` does), of a stored stamp's local date; '' when the stamp is not a usable instant. */
function shortDateOf(ms, today) {
  const date = typeof ms === 'number' && Number.isFinite(ms) ? localDate(ms) : '';
  if (date === '') return '';
  return `${formatShortDate(date)}${date.slice(0, 4) === today.slice(0, 4) ? '' : `, ${Number(date.slice(0, 4))}`}`;
}

/**
 * The plain frozen data one card shows: `{ key, id, title, completed, color, due, description, iconId, inlineIcon, attachments, inline, marker, reason,
 * deleteReason }`. `due` is `dueLabel`'s result, `inlineIcon` a boolean, `attachments` `[{ name, fileId, inline }]` (`fileId` is the reference's id when it is a
 * file id and the files are usable, else null, which shows `(unavailable)`; an inline entry is `{ name, fileId: null, inline: true }`), `marker` the text of an
 * inline card (`moving` while the move runs, else `notStored`) or null, `reason` the blocked reason or null and `deleteReason` the reason Delete refuses
 * (the store's, else `inlineNoId` for an inline view without a string id, else `ctx.repeat`, else null). No field holds a data URL. See the header for `ctx`.
 * v1.4.0 (item 6) adds `kind` (`task` or `event`: the view's own, so an unknown kind is a task), `past` (`isPastEvent`), `dismissed` (an event with `completed`),
 * `over` (`isEventOver`), `tag` (an event's `dismissedTag`, else `pastTag` when over, else `eventTag`; a task's null), `location` (an event's, else ''), `badge`
 * (an event's `{ month: 'DEC', day: '19' }`, undated `{ month: '---', day: '?' }`; a task's null), `canDismiss` (an event that is not past) and `canRestore`
 * (dismissed and not over). An event's `iconId` is null: the badge replaces the picture (the stored icon is untouched). `ctx.now` (ms, a finite number) is required.
 * v1.4.1 (item 3) adds `doneOn` (a completed **task**: `completedOn(date)` of its `completedAt`, or `completedUnknown` when that is not a usable instant; else null;
 * never stamped), `created` (with `ctx.showCreated === true`: `createdOn(date)` of `createdAt` or `createdUnknown`, both kinds; else null), `bell` (a showing,
 * dated item with at least one lead time: frozen `{ count, text }`, the labels in stored order; else null: completed, dismissed, past and undated items have none)
 * and `held` (`ctx.held === true`: the card stays in Active after a check-off). v1.4.2 (item 4) adds `canMove` (`ctx.move`, the view's `moveFacts` entry, is given),
 * `topReason`, `bottomReason` and `swapReason` (the entry's, else null) and `insert` (the entry's, else false). v1.4.3 (item 6) adds `selecting` (`ctx.select.on` is
 * true), `selected` (selecting and `ctx.select.selected` is true) and `selectReason` (`ctx.select.reason` when a string, else null). `due` is `dueLabel(view, today, now)`. **A held completed task** (`held` true, a task, `completed`)
 * keeps its pre-check layout for the hold (FX11-1): its `due` is the Active label (`dueLabel` of the same date and time as an open task), `doneOn` is null and `bell` is the open task's (FX11-10); all three change when the hold ends,
 * so the checkbox, the title and the next card do not move at the click (`completed` stays true: checked, `.done`).
 */
export function cardModel(view, ctx = {}) {
  if (!isObj(view)) throw fail('cardModel', 'view must be an object');
  if (!isObj(ctx)) throw fail('cardModel', 'ctx must be an object');
  const { today, now, moving = false, blocked = null, files = true, repeat = null, showCreated = false, held = false, move = null, select = null } = ctx;
  if (select !== null && select !== undefined && !isObj(select)) throw fail('cardModel', 'ctx.select must be an object');
  if (typeof now !== 'number' || !Number.isFinite(now)) throw fail('cardModel', 'ctx.now must be a finite number');
  const key = typeof ctx.key === 'string' ? ctx.key : cardKeys([view])[0];
  const inline = view.holdsInline === true;
  const event = isEvent(view);
  const dismissed = event && view.completed === true;
  const over = event && isEventOver(view, now);
  const past = isPastEvent(view, now); // the one predicate (FX10-7); `dismissed` and `over` stay for the tag
  const holding = held === true && !event && view.completed === true; // FX11-1: a held card keeps its pre-check layout until the hold ends
  const leads = (Array.isArray(view.reminders) ? view.reminders : []).filter((m) => Number.isSafeInteger(m) && m >= 0);
  const attachments = (Array.isArray(view.attachments) ? view.attachments : []).map((a) => Object.freeze({
    name: typeof a.name === 'string' && a.name !== '' ? a.name : WORDS.fileName,
    fileId: a.inline === true || files !== true || a.fileId !== true ? null : a.id,
    inline: a.inline === true,
  }));
  return Object.freeze({
    key,
    id: hasStringId(view) ? view.id : null,
    title: shownTitle(view),
    completed: view.completed === true,
    color: typeof view.color === 'string' ? view.color : null,
    due: holding ? dueLabel({ due: view.due, dueTime: view.dueTime, completed: false }, today, now) : dueLabel(view, today, now),
    description: typeof view.description === 'string' ? view.description : '',
    iconId: !event && files === true && typeof view.iconId === 'string' ? view.iconId : null,
    inlineIcon: typeof view.inlineIcon === 'string' && view.inlineIcon !== '',
    attachments: Object.freeze(attachments),
    inline,
    marker: inline ? (moving === true ? WORDS.moving : WORDS.notStored) : null,
    reason: blocked ?? inlineReason(view, moving),
    deleteReason: blocked ?? (inline && !hasStringId(view) ? WORDS.inlineNoId : typeof repeat === 'string' ? repeat : null),
    kind: event ? 'event' : 'task',
    past,
    dismissed,
    over,
    tag: !event ? null : dismissed ? WORDS.dismissedTag : over ? WORDS.pastTag : WORDS.eventTag,
    location: event && typeof view.location === 'string' ? view.location : '',
    badge: event ? badgeOf(view.due) : null,
    canDismiss: event && !past,
    canRestore: dismissed && !over,
    doneOn: !event && !holding && view.completed === true ? (shortDateOf(view.completedAt, today) === '' ? WORDS.completedUnknown : WORDS.completedOn(shortDateOf(view.completedAt, today))) : null,
    created: showCreated === true ? (shortDateOf(view.createdAt, today) === '' ? WORDS.createdUnknown : WORDS.createdOn(shortDateOf(view.createdAt, today))) : null,
    bell: (view.completed !== true || holding) && !past && isDate(view.due) && leads.length > 0 ? Object.freeze({ count: leads.length, text: WORDS.reminders(leads.map(leadLabel)) }) : null,
    held: held === true,
    canMove: isObj(move),
    topReason: isObj(move) && typeof move.topReason === 'string' ? move.topReason : null,
    bottomReason: isObj(move) && typeof move.bottomReason === 'string' ? move.bottomReason : null,
    swapReason: isObj(move) && typeof move.swapReason === 'string' ? move.swapReason : null,
    insert: isObj(move) && move.insert === true,
    selecting: isObj(select) && select.on === true,
    selected: isObj(select) && select.on === true && select.selected === true,
    selectReason: isObj(select) && typeof select.reason === 'string' ? select.reason : null,
  });
}

/** Whether two models are equal field by field (the attachments by name, file id and inline flag; the due label by text and state; the badge by month and day; the bell by count and text). */
export function sameModel(a, b) {
  if (!isObj(a) || !isObj(b)) return false;
  for (const name of ['key', 'id', 'title', 'completed', 'color', 'description', 'iconId', 'inlineIcon', 'inline', 'marker', 'reason', 'deleteReason', 'kind', 'past', 'dismissed', 'over', 'tag', 'location', 'canDismiss', 'canRestore', 'doneOn', 'created', 'held', 'canMove', 'topReason', 'bottomReason', 'swapReason', 'insert', 'selecting', 'selected', 'selectReason']) {
    if (a[name] !== b[name]) return false;
  }
  if ((a.badge === null) !== (b.badge === null)) return false;
  if (a.badge !== null && (a.badge.month !== b.badge.month || a.badge.day !== b.badge.day)) return false;
  if ((a.bell === null) !== (b.bell === null)) return false;
  if (a.bell !== null && (a.bell.count !== b.bell.count || a.bell.text !== b.bell.text)) return false;
  return a.due.text === b.due.text && a.due.state === b.due.state && sameAttachments(a.attachments, b.attachments);
}

// ---------- titles and focus ----------

const TITLE_MAX = 40;

/** At most 40 code points of `title`, else its first 39 and `…`. */
export function shortTitle(title) {
  const text = typeof title === 'string' ? title : '';
  let count = 0;
  let cut = text.length;
  for (let i = 0; i < text.length; i++) {
    if (count === TITLE_MAX - 1) cut = i;
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    count++;
    if (count > TITLE_MAX) return `${text.slice(0, cut)}…`;
  }
  return text;
}

/**
 * The key whose card takes the focus when the focused card `key` left its section in a redraw: `before` and `after` are the section's keys in order. The next
 * card of `before` that is still in `after`, else the previous one, else null; null too when `key` was not in `before` or is still in `after`.
 */
export function focusAfter(before, after, key) {
  if (!Array.isArray(before) || !Array.isArray(after)) throw fail('focusAfter', 'before and after must be arrays');
  const at = before.indexOf(key);
  if (at < 0) return null;
  const now = new Set(after);
  if (now.has(key)) return null;
  for (let i = at + 1; i < before.length; i++) if (now.has(before[i])) return before[i];
  for (let i = at - 1; i >= 0; i--) if (now.has(before[i])) return before[i];
  return null;
}

// ---------- the toast of a result ----------

/**
 * The actions `resultText` knows: the six of the list, the dialog's `add` and `edit`, Clear completed's `clear` (v1.3.8), an event's `dismiss` and `restore`
 * and Clear past & dismissed events' `clearEvents` (v1.4.0; their Undos are `undoUpdates` and `undoClear`), and the Undos (named after the undo
 * functions of src/core/undo.js; `undoClear` is Clear completed's, `undoRemoval` over its `removed`: it follows `undoRemoval`'s rows).
 * v1.4.2 (item 4) adds the keyboard reorder's `moveTop`, `moveBottom` and `swap`, and `undoSwap`, which follows `undoMoves`' rows (the same `moved`, `skipped`, `missing`).
 */
export const ACTIONS = Object.freeze(['complete', 'uncomplete', 'delete', 'duplicate', 'color', 'move', 'add', 'edit', 'clear', 'dismiss', 'restore', 'clearEvents', 'moveTop', 'moveBottom', 'swap', 'reschedule', 'undoUpdates', 'undoMoves', 'undoDuplicate', 'undoAdd', 'undoRemoval', 'undoClear', 'undoSwap']);

const error = (text) => Object.freeze({ text, kind: 'error', undo: false });
const info = (text) => Object.freeze({ text, kind: 'info', undo: false });
const withUndo = (text) => Object.freeze({ text, kind: 'info', undo: true });

const count = (x) => (Array.isArray(x) ? x.length : 0);

const MOVE_ACTIONS = Object.freeze(['move', 'moveTop', 'moveBottom', 'swap', 'reschedule', 'bulkTop', 'bulkBottom']);

/**
 * The error text of a refused or failed result, a missing one, or null for a status that is neither. A refused `inline` of one of the four move actions says
 * `moveInline` (v1.4.2: "can't be moved", not "can't be changed"); a refused `repeated` (the store's: an item that shares its id) says `moveRepeated`.
 * v1.4.4: a refused `file-gone` says `iconGone`, and a failed look for a saved icon's record (`stage: 'look'`) says `iconNotRead`.
 */
export function errorTextOf(result, action) {
  // The dialog's file failures first: a refusal because file storage is down, a failed put (item 5's `stage: 'files'`) before the store's causes.
  if (result.status === 'refused' && result.reason === 'files') return WORDS.filesDown;
  if (result.status === 'failed' && result.stage === 'files') return result.cause === 'full' ? WORDS.fileFull : WORDS.fileNotStored;
  if (result.status === 'failed' && result.stage === 'look') return WORDS.iconNotRead;
  switch (result.status) {
    case 'missing':
      return WORDS.missing;
    case 'refused':
      switch (result.reason) {
        case 'inline': return MOVE_ACTIONS.includes(action) ? WORDS.moveInline : WORDS.inline;
        case 'repeated': return WORDS.moveRepeated;
        case 'date-changed': return WORDS.dateChanged;
        case 'file-gone': return WORDS.iconGone;
        case 'read-only': return readOnlyText(result.why);
        case 'foreign-pending': return WORDS.foreign;
        case 'closed':
        case 'not-loaded': return WORDS.reload;
        default: return WORDS.failed;
      }
    case 'failed':
      switch (result.cause) {
        case 'full': return WORDS.full;
        case 'lock-wait': return WORDS.lockWait;
        case 'stale': return WORDS.stale;
        default: return WORDS.failed;
      }
    default:
      return null;
  }
}

/** The toast of an Undo's own result (item 21's four rows): never a success it didn't have. */
function undoText(action, result) {
  const written = result.status === 'written';
  let done;
  let held; // skipped or kept: something left alone
  let missing = count(result.missing);
  let inline = false;
  let changed = false;
  if (action === 'undoUpdates') {
    done = count(result.restored);
    held = count(result.skipped);
    for (const s of Array.isArray(result.skipped) ? result.skipped : []) {
      for (const f of Array.isArray(s.fields) ? s.fields : []) {
        if (f.reason === 'inline') inline = true;
        else changed = true;
      }
    }
  } else if (action === 'undoMoves' || action === 'undoSwap') {
    done = count(result.moved);
    held = count(result.skipped);
    inline = held > 0;
  } else if (action === 'undoDuplicate' || action === 'undoAdd') {
    done = count(result.removed);
    held = count(result.kept);
    changed = held > 0;
  } else {
    done = count(result.reinserted); // undoRemoval and undoClear
    held = count(result.skipped);
    missing = 0;
  }
  if (done > 0) return held + missing > 0 ? info(WORDS.undoSome) : null; // row 1 (all undone) shows nothing
  if (!written && result.status !== 'noop') return null;
  if (action === 'undoRemoval' || action === 'undoClear') return held > 0 ? info(WORDS.undoBack) : null;
  if (changed) return error(WORDS.undoChanged);
  if (inline) return error(WORDS.inline);
  if (held > 0) return error(WORDS.undoChanged);
  if (missing > 0) return error(WORDS.undoMissing);
  return null;
}

/**
 * The toast of a store result (item 21), as frozen `{ text, kind: 'info' | 'error', undo }` (`undo`: the toast carries an Undo), or null for no toast.
 * `action` is one of `ACTIONS`; `title` is the title of the item the result names (never the clicked card's), shortened here. A `written` result of the six
 * actions says what happened, with Undo; a `noop` says nothing, except a delete (`skipped` and nothing removed is the inline error, all `missing` the
 * missing error: never a silent no-op). A refusal, a failure and `missing` are error texts. An Undo's own result is item 21's four rows.
 * `clear` (v1.3.8): a result that removed tasks says `cleared(n, kept)` with Undo (`n` the removed, `kept` the `skipped`: completed tasks whose files aren't in
 * storage yet); one that removed none says `nothingToClear`. `clearEvents` (v1.4.0) is the same with `clearedEvents`, which also counts `shared` (a repeated-id twin the store kept: its own clause, FX10-8). `dismiss` and `restore` (a written
 * result, with Undo) say `dismissed(t)` and `restored(t)`. v1.4.2: `moveTop` and `moveBottom` say `movedTop(t)` and `movedBottom(t)`, `swap` says `swapped(t, other)` (`other`,
 * the second item's title, is shortened like `title`; absent or empty reads `(Untitled)`), each written result with Undo; the drop's `move` still says `Moved`.
 * v1.5.2: `reschedule` says `rescheduled(t, d)` with Undo, `d` being `other` (`dateText`'s words, not shortened); `noop` says nothing and a refused
 * `date-changed` says `dateChanged`. Its Undo is `undoUpdates`.
 */
export function resultText(action, result, title, other) {
  if (!ACTIONS.includes(action)) throw fail('resultText', 'action must be one of ACTIONS');
  if (!isObj(result) || typeof result.status !== 'string') throw fail('resultText', 'result must be a store result');
  const bad = errorTextOf(result, action);
  if (bad !== null) return error(bad);
  const t = shortTitle(typeof title === 'string' && title !== '' ? title : WORDS.untitled);
  const o = shortTitle(typeof other === 'string' && other !== '' ? other : WORDS.untitled);
  if (action.startsWith('undo')) return undoText(action, result);
  if (action === 'clear' || action === 'clearEvents') {
    const removed = count(result.removed);
    if (removed > 0 && (result.status === 'written' || result.status === 'noop')) {
      return withUndo(action === 'clear' ? WORDS.cleared(removed, count(result.skipped)) : WORDS.clearedEvents(removed, count(result.skipped), count(result.shared)));
    }
    return result.status === 'written' || result.status === 'noop' ? info(WORDS.nothingToClear) : null;
  }
  if (action === 'delete') {
    const removed = count(result.removed);
    if (removed > 0 && (result.status === 'written' || result.status === 'noop')) return withUndo(WORDS.deleted(t));
    if (count(result.skipped) > 0) return error(WORDS.inline);
    if (count(result.missing) > 0) return error(WORDS.missing);
    return null;
  }
  if (result.status !== 'written') return null;
  switch (action) {
    case 'complete': return withUndo(WORDS.completed(t));
    case 'uncomplete': return withUndo(WORDS.uncompleted);
    case 'dismiss': return withUndo(WORDS.dismissed(t));
    case 'restore': return withUndo(WORDS.restored(t));
    case 'duplicate': return withUndo(WORDS.duplicated(t));
    case 'add': return withUndo(WORDS.added(t));
    case 'edit': return withUndo(WORDS.saved(t));
    case 'color': return withUndo(WORDS.colorSet);
    case 'moveTop': return withUndo(WORDS.movedTop(t));
    case 'moveBottom': return withUndo(WORDS.movedBottom(t));
    case 'swap': return withUndo(WORDS.swapped(t, o));
    case 'reschedule': return withUndo(WORDS.rescheduled(t, typeof other === 'string' ? other : ''));
    default: return withUndo(WORDS.moved); // move
  }
}

// ---------- the toasts of the bulk actions (v1.4.3, item 6) ----------

/** The bulk bar's actions: ✓ Complete, ● Set color ▾, Move ▾ (to the top, to the bottom) and Delete. `bulkText` knows these. */
export const BULK_ACTIONS = Object.freeze(['bulkComplete', 'bulkColor', 'bulkTop', 'bulkBottom', 'bulkDelete']);

/** How many distinct ids `list` holds (a class is counted once per id, however the store listed it); 0 for what is not an array. */
const distinct = (list) => (Array.isArray(list) ? new Set(list).size : 0);

/**
 * The toast of a bulk action's store result (`updateItems`, `moveItems`, `removeItems`), as frozen `{ text, kind, undo }`. A refusal, a failure or a `missing`
 * status is `errorTextOf`'s error text, with no Undo. Else `n` is what was written (`results`, or `removed`, of a `written` result; 0 for a `noop`) and the text is
 * the lead (`n completed`, `Color set for n items`, `n moved to the top`, `n moved to the bottom`, `n deleted`; left out when `n` is 0), then each class that is
 * not empty, in this order, joined by `, `: `k skipped: files not in storage yet`, `e events left alone`, `c not active`, `a already completed` (`already that
 * color`), `s skipped: shared id`, `m deleted in another tab` (each a count of distinct ids). `n > 0` is info with Undo, `n === 0` info without. A Move `noop`
 * that has results (the selection already stood at that edge) says `atTop` or `atBottom`, its final period dropped when clauses follow, and has no Undo.
 */
export function bulkText(action, result) {
  if (!BULK_ACTIONS.includes(action)) throw fail('bulkText', 'action must be one of BULK_ACTIONS');
  if (!isObj(result) || typeof result.status !== 'string') throw fail('bulkText', 'result must be a store result');
  const bad = errorTextOf(result, action);
  if (bad !== null) return error(bad);
  if (result.status !== 'written' && result.status !== 'noop') return error(WORDS.failed);
  const written = result.status === 'written';
  const moving = action === 'bulkTop' || action === 'bulkBottom';
  const list = action === 'bulkDelete' ? result.removed : result.results;
  const n = written ? count(list) : 0;
  const clauses = [];
  const clause = (ids, text) => {
    const k = distinct(ids);
    if (k > 0) clauses.push(text(k));
  };
  clause(result.skipped, WORDS.bulkSkippedInline);
  clause(result.events, WORDS.bulkEventsLeft);
  clause(result.inactive, WORDS.bulkNotActive);
  clause(result.unchanged, action === 'bulkColor' ? WORDS.bulkAlreadyColor : WORDS.bulkAlreadyCompleted);
  clause(result.shared, WORDS.bulkSkippedShared);
  clause(result.missing, WORDS.bulkGone);
  if (moving && !written && count(result.results) > 0) {
    const head = action === 'bulkTop' ? WORDS.atTop : WORDS.atBottom;
    return info(clauses.length > 0 ? `${head.replace(/\.$/, '')}, ${clauses.join(', ')}` : head);
  }
  const leads = {
    bulkComplete: WORDS.bulkCompleted, bulkColor: WORDS.bulkColored, bulkTop: WORDS.bulkMovedTop, bulkBottom: WORDS.bulkMovedBottom, bulkDelete: WORDS.bulkDeleted,
  };
  if (n > 0) clauses.unshift(leads[action](n));
  if (clauses.length === 0) return info(WORDS.bulkNoneLeft);
  const text = clauses.join(', ');
  return n > 0 ? withUndo(text) : info(text);
}

/** The Undos a bulk action offers: `undoUpdates` (Complete, Set color), `undoMoves` (Move) and `undoRemoval` (Delete). */
const BULK_UNDOS = Object.freeze(['undoUpdates', 'undoMoves', 'undoRemoval']);

/**
 * The toast of a bulk action's Undo (`undoText` says "the item": a bulk Undo says "the items"), or null for no toast: `errorTextOf` first, then everything back is
 * null (as `undoText`'s row 1), some back is `undoSome`, none back is `bulkUndoBack` (info) for a removal whose items were all in the list already, else
 * `bulkUndoNone` (error: something else changed them). A status that is neither `written` nor `noop` has no toast of its own.
 */
export function bulkUndoText(action, result) {
  if (!BULK_UNDOS.includes(action)) throw fail('bulkUndoText', 'action must be undoUpdates, undoMoves or undoRemoval');
  if (!isObj(result) || typeof result.status !== 'string') throw fail('bulkUndoText', 'result must be a store result');
  const bad = errorTextOf(result, action);
  if (bad !== null) return error(bad);
  if (result.status !== 'written' && result.status !== 'noop') return null;
  const removal = action === 'undoRemoval';
  const done = count(action === 'undoUpdates' ? result.restored : action === 'undoMoves' ? result.moved : result.reinserted);
  const held = count(result.skipped);
  const missing = removal ? 0 : count(result.missing);
  if (done > 0) return held + missing > 0 ? info(WORDS.undoSome) : null;
  return removal && held > 0 ? info(WORDS.bulkUndoBack) : error(WORDS.bulkUndoNone);
}
