// src/ui/task-model.js (v1.3.7, item 8; roadmap sections 4.4 and 7): everything the task dialog decides that needs no DOM. Pure: it imports
// the theme presets' `SWATCHES`, `time.js`' `isTime`, `localDate` and `formatShortDate`, and `schema.js`' `ITEM_FIELDS` only, has no DOM, no storage, no clock, logs nothing and never writes. Every user string
// stays a string here: the dialog puts it in the page with `textContent` or as an attribute value.
//
//   TASK_WORDS                  every sentence the dialog shows (frozen; tests import them instead of copying; a later version changes one here only;
//                               v1.4.2: `newAtTitle(n)` and `newEventAtTitle(n)`, the titles of a dialog opened from an insert line)
//   sizeOf(bytes)               a file's size for a row: `512 B`, `12 KB`, `3.4 MB`
//   controlValues(view)         what the controls get at open: { title, due, description, color, kind, dueTime, endTime, location, reminders }
//   timeValue(v)                a time control's value cut to `HH:MM` (a value with seconds is cut), else ''
//   changedFields(snapshot, values)  the fields whose control value differs from the snapshot: { title?, due?, description?, color?, kind?, dueTime?, endTime?, location?, reminders? }
//   titleError(values)          TASK_WORDS.titleNeeded (eventTitleNeeded for an event) for an empty (trimmed) title, else null
//   eventError(values, snapshot)  { field: 'due' | 'start', text } for an event without a date or with an end and no start, else null
//   taskTimeError(values, snapshot)  { field: 'start', text } for a task whose changed time has no date, else null (v1.4.1)
//   LEAD_PRESETS, LEAD_UNITS, LEAD_MAX_MINUTES, LEAD_MAX_COUNT  the reminder lead times' presets, units and the dialog's limits (v1.4.1)
//   leadText(m), leadLabel(m)   `1 hour`, `90 minutes`; `1 hour before`, `At the time`
//   leadOf(amount, unit)        a custom lead time: { minutes } or { error: 'amount' | 'far' }
//   addLead(list, m), removeLead(list, m)  the dialog's lead list (ascending, no repeats), frozen
//   reminderHint(mode)          the line under Remind me for the reminders' mode (v1.8.2): `on`, `paused`, else (`locked`, `leaving`, `unknown`) locked
//   startingLeads(state)        the lead times a New starts with: the engine state's `defaults` while it is `on` or `paused`, else null
//   createdLine(createdAt, today)  `Created Nov 28` (v2.0.0: the card's date form, with the year when it is not `today`'s), '' for no usable stamp
//
// The snapshot is what the controls hold right after the open assigned them (the dialog reads it back from the controls: a color input turns `#abc` into
// `#aabbcc`, a date input turns an invalid date into ''), so an untouched field is never written. A TypeError names the function and the argument, never a value.
//
// It must never: hold a data URL, a file id or a URL, or put a stored value in an error message.

import { SWATCHES } from '../theme/presets.js';
import { formatShortDate, isDate, isTime, localDate } from '../core/time.js';
import { ITEM_FIELDS } from '../core/schema.js';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';

/**
 * Every sentence of the task dialog. `removeFile(name)` and `keepFile(name)` are the labels of a row's ✕ and ↶ button; a name is the shown one (never a stored
 * value that is not a string). `taskColor` is the color input's `aria-label`.
 */
export const TASK_WORDS = Object.freeze({
  // the title of each mode
  newTitle: 'New task',
  // v1.4.2 (item 5): the title of a dialog opened from an insert line; `n` is the 1-based place the new item takes in the Active section
  newAtTitle: (n) => `New task at position ${n}`,
  newEventAtTitle: (n) => `New event at position ${n}`,
  editTitle: 'Edit task',
  viewTitle: 'View task',
  // the labels
  title: 'Title',
  due: 'Due date',
  color: 'Color',
  taskColor: 'Task color',
  themeColor: 'Theme color',
  icon: 'Icon',
  description: 'Description',
  markdown: '(Markdown supported)',
  attachments: 'Attachments',
  // the placeholders
  titlePlaceholder: 'What needs doing?',
  descriptionPlaceholder: 'Details, links, **bold**, _italic_…',
  // the buttons and the note
  save: 'Save',
  saving: 'Saving…',
  cancel: 'Cancel',
  close: 'Close',
  upload: 'Upload…',
  removeIcon: 'Remove icon',
  keepIcon: 'Keep icon',
  addFiles: 'Add files…',
  removeFile: (name) => `Remove ${name}`,
  keepFile: (name) => `Keep ${name}`,
  note: 'Ctrl+Enter to save',
  // the icon and the rows
  currentIcon: 'Current icon',
  iconNotShown: 'Icon not shown yet',
  noIcon: 'No icon',
  newBadge: 'new',
  removedOnSave: 'removed on Save',
  // the error under the fields
  titleNeeded: 'Give the task a title.',
  // events (v1.4.0, item 7)
  newEventTitle: 'New event',
  editEventTitle: 'Edit event',
  viewEventTitle: 'View event',
  kindGroup: 'Item type',
  kindTask: 'Task',
  kindEvent: 'Event',
  location: 'Location',
  locationPlaceholder: 'Where?',
  eventDate: 'Date',
  startsAt: 'Starts at',
  to: 'to',
  startTime: 'Start time',
  endTime: 'End time',
  dateNeeded: 'Events need a date.',
  // v2.0.0: what a date or time control holds that is no date or time (half typed, 06/31: its value reads as ''; a five-digit or a half-typed year: `isTypedDate`)
  dateInvalid: 'Enter a real date, or clear the field.',
  timeInvalid: 'Enter a complete time, or clear the field.',
  startNeeded: 'Add a start time, or clear the end time.',
  eventTitleNeeded: 'Give the event a title.',
  eventColor: 'Event color',
  // the due time and the reminders (v1.4.1, items 4 and 5)
  dueTimeCaption: 'Due time (optional)',
  dueTimeLabel: 'Due time',
  remindMe: 'Remind me',
  remindHint: '(pick any number)',
  // v1.8.2 (item 5): the line under Remind me, by the reminders' mode when the dialog opens (`reminderHint`)
  remindLocked: 'Reminders are sent by the reminder server and need an access key. Unlock it in Settings › Notifications.',
  remindPaused: 'Reminders are paused in Settings › Notifications.',
  remindOn: 'Sent through ntfy to your topic.',
  leadAtTime: 'At the time',
  customLead: 'Custom',
  customAmount: 'Custom amount',
  customUnit: 'Unit',
  unitMinutes: 'minutes',
  unitHours: 'hours',
  unitDays: 'days',
  addLead: '＋ Add',
  removeLead: (label) => `Remove reminder: ${label}`,
  leadDuplicate: (label) => `${label} is already in the list`,
  leadAmount: 'Enter a whole number, 1 or more.',
  leadFar: 'Reminders can be at most 365 days before.',
  leadTooMany: 'An item can have up to 10 reminders.',
  timeNeedsDate: 'Add a due date, or clear the time.',
  // v2.0.0 (O16): when the item was made, in the foot of Edit and View; `date` is `createdLine`'s
  createdOn: (date) => `Created ${date}`,
  // the question after a save whose item another tab deleted. Changes on purpose in v1.4.0 (point 13): it can be an event, so it says "item".
  questionTitle: 'This item was deleted',
  questionText: 'Another tab deleted this item while you were editing it. Save your changes as a new item, or discard them.',
  saveAsNew: 'Save as new',
  discard: 'Discard',
});

/**
 * A file's size for a row: bytes below 1 KB (`512 B`), whole KB below 1 MB (`12 KB`, rounded; never `1024 KB`), else MB with one decimal (`3.4 MB`).
 * `bytes` is a finite number of at least 0 (a blob's size), else a TypeError.
 */
export function sizeOf(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) throw fail('sizeOf', 'bytes must be a non-negative number');
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const kb = Math.round(bytes / 1024);
  if (kb < 1024) return `${kb} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * What the controls get at open: the view's title, due and description, and its color, or the first swatch's for an item with none (a color input always
 * holds a color: the dialog never writes it unless the user changes it); v1.4.0 adds `kind` (`'event'` for an event, else `'task'`: an unknown kind shows as a
 * task), `dueTime` and `endTime` (a stored `HH:MM`, else '': a stored `9:30` shows empty and, untouched, is never sent) and `location` ('' for none).
 * v1.4.1 adds `reminders`: a frozen copy of the view's cleaned lead list (an untouched stored `[1440, 60, 60]` is never written). `view` is an item view; a
 * TypeError otherwise.
 */
export function controlValues(view) {
  if (!isObj(view)) throw fail('controlValues', 'view must be an object');
  return Object.freeze({
    title: typeof view.title === 'string' ? view.title : '',
    due: typeof view.due === 'string' ? view.due : '',
    description: typeof view.description === 'string' ? view.description : '',
    color: typeof view.color === 'string' && view.color !== '' ? view.color : SWATCHES[0].value,
    kind: view.kind === 'event' ? 'event' : 'task',
    dueTime: isTime(view.dueTime) ? view.dueTime : '',
    endTime: isTime(view.endTime) ? view.endTime : '',
    location: typeof view.location === 'string' ? view.location : '',
    reminders: Object.freeze(Array.isArray(view.reminders) ? [...view.reminders] : []),
  });
}

/**
 * The value of a time control as `HH:MM`: a browser's `<input type="time">` gives `'08:05:30'` when a value with seconds was set, so the first five characters of
 * a `HH:MM`, `HH:MM:SS` or `HH:MM:SS.fff` value, else '' (an empty or invalid value, and anything that is not a string).
 */
export function timeValue(v) {
  if (typeof v !== 'string') return '';
  const m = /^(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(v);
  return m !== null && isTime(m[1]) ? m[1] : '';
}

const FIELDS = ['title', 'due', 'description', 'color', 'kind', 'dueTime', 'endTime', 'location'];
const EVENT_ONLY = ['endTime'];

function checkValues(values, fn, name) {
  if (!isObj(values)) throw fail(fn, `${name} must be an object`);
  for (const f of FIELDS) if (typeof values[f] !== 'string') throw fail(fn, `${name}.${f} must be a string`);
  if (values.kind !== 'task' && values.kind !== 'event') throw fail(fn, `${name}.kind must be task or event`);
}

/** `changedFields` only: `reminders` is a lead list by the schema's own rule (strictly ascending safe integers, none negative), so `[60, 60]` never reaches `saveTask`. */
function checkReminders(values, fn, name) {
  if (!Array.isArray(values.reminders) || !ITEM_FIELDS.reminders.valid(values.reminders)) throw fail(fn, `${name}.reminders must be a lead list`);
}

/**
 * The fields whose control value differs from the snapshot, as a frozen `{ title?, due?, description?, color?, kind?, dueTime?, endTime?, location?, reminders? }`
 * holding the new values. The title is compared trimmed on both sides and sent trimmed; due, description, color, kind and `dueTime` are compared as they are
 * (`kind` with the snapshot's, `controlValues`' view kind, never the raw stored one: an item of an unknown kind whose segment ends on Task sends no `kind`, §4.2).
 * **`dueTime` is sent for both kinds** (v1.4.1); **the event fields (`endTime`, `location`) are sent only when `values.kind` is `event`**: a task's hidden event
 * fields are never written. The location is compared trimmed on both sides and sent trimmed. `reminders` (an array on both sides, each a lead list by
 * `ITEM_FIELDS.reminders.valid`, else a TypeError) is sent as a new frozen lead list when it differs element by element. Equal values give `{}`: an untouched color,
 * due, time or lead list is never sent. Clearing writes `''` and `[]`, never a removal.
 */
export function changedFields(snapshot, values) {
  checkValues(snapshot, 'changedFields', 'snapshot');
  checkValues(values, 'changedFields', 'values');
  checkReminders(snapshot, 'changedFields', 'snapshot');
  checkReminders(values, 'changedFields', 'values');
  const out = {};
  const title = values.title.trim();
  if (title !== snapshot.title.trim()) out.title = title;
  for (const f of ['due', 'description', 'color', 'kind', 'dueTime']) if (values[f] !== snapshot[f]) out[f] = values[f];
  if (values.reminders.length !== snapshot.reminders.length || values.reminders.some((m, i) => m !== snapshot.reminders[i])) out.reminders = Object.freeze([...values.reminders]);
  if (values.kind === 'event') {
    for (const f of EVENT_ONLY) if (values[f] !== snapshot[f]) out[f] = values[f];
    const where = values.location.trim();
    if (where !== snapshot.location.trim()) out.location = where;
  }
  return Object.freeze(out);
}

/** `TASK_WORDS.titleNeeded` (`eventTitleNeeded` when `values.kind` is `event`) for a title that is empty once trimmed, else null. */
export function titleError(values) {
  if (!isObj(values) || typeof values.title !== 'string') throw fail('titleError', 'values.title must be a string');
  if (values.title.trim() !== '') return null;
  return values.kind === 'event' ? TASK_WORDS.eventTitleNeeded : TASK_WORDS.titleNeeded;
}

/**
 * What stops an event from being saved, as `{ field, text }` (`field` `'due'` or `'start'`), or null. Only an event (`values.kind`) can fail: no date is
 * `dateNeeded` on every save (an event needs a date, D12); an end time with no start time is `startNeeded`, **only when the end or the start differs from the
 * snapshot's** (a new item's snapshot has no times, so a new one asks; a stored end-only event, which classic or an import can write, saves a title edit and
 * keeps its `endTime`: the dialog never asks the user to clear a value they didn't touch). `values` and `snapshot` are as for `changedFields`.
 */
export function eventError(values, snapshot) {
  checkValues(values, 'eventError', 'values');
  checkValues(snapshot, 'eventError', 'snapshot');
  if (values.kind !== 'event') return null;
  if (values.due === '') return Object.freeze({ field: 'due', text: TASK_WORDS.dateNeeded });
  const touched = values.dueTime !== snapshot.dueTime || values.endTime !== snapshot.endTime;
  if (values.endTime !== '' && values.dueTime === '' && touched) return Object.freeze({ field: 'start', text: TASK_WORDS.startNeeded });
  return null;
}

/**
 * True for a date a person can have meant by what a date field holds (v2.0.0, R1-7-2): a date from the year 1000 on. A half-typed year (`2`, `20`), and in
 * Firefox one typed with a digit too many (`0007`), is a real date to the control. The fields have no `max`: with one, Chromium keeps four digits of a typed
 * year (202777 reads as 2777). Only a changed date is asked, so a stored one never blocks another field's edit.
 */
export const isTypedDate = (value) => isDate(value) && value >= '1000-01-01';

/**
 * What stops a task from being saved for its time, as `{ field: 'start', text: timeNeedsDate }`, or null (v1.4.1). A task (`values.kind`) with a due time and no
 * date fails **only when `due` or `dueTime` differs from the snapshot's**: a time classic left on a date it cleared is kept and never blocks a title edit. An event
 * is `eventError`'s. `values` and `snapshot` are as for `changedFields` (no `reminders` needed).
 */
export function taskTimeError(values, snapshot) {
  checkValues(values, 'taskTimeError', 'values');
  checkValues(snapshot, 'taskTimeError', 'snapshot');
  if (values.kind !== 'task' || values.dueTime === '' || values.due !== '') return null;
  if (values.due === snapshot.due && values.dueTime === snapshot.dueTime) return null;
  return Object.freeze({ field: 'start', text: TASK_WORDS.timeNeedsDate });
}

// ---------- reminder lead times (v1.4.1, item 4) ----------

/** The two presets of Remind me, F3's order: 1 day, 1 hour (minutes before the due instant). */
export const LEAD_PRESETS = Object.freeze([1440, 60]);
/** The custom units, in minutes. */
export const LEAD_UNITS = Object.freeze({ minutes: 1, hours: 60, days: 1440 });
/** A custom lead time is at most 365 days. These two caps are the dialog's only: `ITEM_FIELDS` has none. */
export const LEAD_MAX_MINUTES = 525600;
export const LEAD_MAX_COUNT = 10;

const isLead = (m) => Number.isSafeInteger(m) && m >= 0;

function checkLead(m, fn) {
  if (!isLead(m)) throw fail(fn, 'm must be a non-negative safe integer');
}

function checkLeadList(list, fn) {
  if (!Array.isArray(list)) throw fail(fn, 'list must be an array');
  for (const m of list) if (!isLead(m)) throw fail(fn, 'list must hold non-negative safe integers');
}

const unit = (n, name) => `${n} ${name}${n === 1 ? '' : 's'}`;

/** A lead time in words: the largest of days, hours and minutes that divides it evenly, singular at 1 (`1 day`, `2 days`, `25 hours`, `90 minutes`, `0 minutes`). */
export function leadText(m) {
  checkLead(m, 'leadText');
  if (m > 0 && m % LEAD_UNITS.days === 0) return unit(m / LEAD_UNITS.days, 'day');
  if (m > 0 && m % LEAD_UNITS.hours === 0) return unit(m / LEAD_UNITS.hours, 'hour');
  return unit(m, 'minute');
}

/** The label of a lead time: `At the time` for 0 (right for a task and an event), else `leadText(m)` and ` before`. */
export function leadLabel(m) {
  checkLead(m, 'leadLabel');
  return m === 0 ? TASK_WORDS.leadAtTime : `${leadText(m)} before`;
}

/**
 * A custom lead time from the amount input's `value` and a unit name (a key of `LEAD_UNITS`; any other is a TypeError): `{ minutes }`, or `{ error: 'amount' }`
 * when the amount is not 1 to 6 digits (`1.5`, `1e3`, `-2`, an empty one) or is 0, or `{ error: 'far' }` when it is more than 365 days. The browser's own
 * `validity` is never trusted (`1e3` is valid in all three engines).
 */
export function leadOf(amount, unitName) {
  if (typeof unitName !== 'string' || !Object.hasOwn(LEAD_UNITS, unitName)) throw fail('leadOf', 'unit must be minutes, hours or days');
  if (typeof amount !== 'string' || !/^\d{1,6}$/.test(amount)) return Object.freeze({ error: 'amount' });
  const n = Number(amount);
  if (n < 1) return Object.freeze({ error: 'amount' });
  const minutes = n * LEAD_UNITS[unitName];
  return minutes > LEAD_MAX_MINUTES ? Object.freeze({ error: 'far' }) : Object.freeze({ minutes });
}

/**
 * The lead list with `m` added, as frozen `{ list, error }`: `error` is null, `'duplicate'` (`m` is in the list; checked first) or `'tooMany'` (the list already
 * holds `LEAD_MAX_COUNT` or more); on an error the list is unchanged. The list is sorted numerically (never the default sort: `[5, 60, 1440]`).
 */
export function addLead(list, m) {
  checkLeadList(list, 'addLead');
  checkLead(m, 'addLead');
  if (list.includes(m)) return Object.freeze({ list: Object.freeze([...list]), error: 'duplicate' });
  if (list.length >= LEAD_MAX_COUNT) return Object.freeze({ list: Object.freeze([...list]), error: 'tooMany' });
  return Object.freeze({ list: Object.freeze([...list, m].sort((a, b) => a - b)), error: null });
}

/** The lead list without `m`, frozen (an `m` that is not in it leaves it as it is). */
export function removeLead(list, m) {
  checkLeadList(list, 'removeLead');
  checkLead(m, 'removeLead');
  return Object.freeze(list.filter((x) => x !== m));
}

/** The line under Remind me (v1.8.2, item 5): what becomes of the lead times now. */
export function reminderHint(mode) {
  if (mode === 'on') return TASK_WORDS.remindOn;
  return mode === 'paused' ? TASK_WORDS.remindPaused : TASK_WORDS.remindLocked;
}

/**
 * The lead times a New starts with (v1.8.2, item 5): the default lead times of the engine's `state()`, only while this browser is unlocked (`on` or `paused`)
 * and only when there are some; else null. `state` null (no engine) gives null.
 */
export function startingLeads(state) {
  if (!isObj(state) || (state.mode !== 'on' && state.mode !== 'paused')) return null;
  return Array.isArray(state.defaults) && state.defaults.length > 0 ? state.defaults : null;
}

/**
 * The line of the Edit and View dialogs that says when the item was made (v2.0.0, O16): `createdOn` of the local date of `createdAt`, in the card's form
 * (`Nov 28`, with `, <year>` when the year is not `today`'s); '' when `createdAt` is not a usable instant (the dialog then has no line). `today` is a
 * `YYYY-MM-DD` the dialog passes (this module reads no clock).
 */
export function createdLine(createdAt, today) {
  if (typeof today !== 'string') throw fail('createdLine', 'today must be a date string');
  const date = typeof createdAt === 'number' && Number.isFinite(createdAt) ? localDate(createdAt) : '';
  if (date === '') return '';
  const year = date.slice(0, 4) === today.slice(0, 4) ? '' : `, ${Number(date.slice(0, 4))}`;
  return TASK_WORDS.createdOn(`${formatShortDate(date)}${year}`);
}
