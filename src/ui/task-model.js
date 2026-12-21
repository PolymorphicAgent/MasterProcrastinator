// src/ui/task-model.js (v1.3.7, item 8; roadmap sections 4.4 and 7): everything the task dialog decides that needs no DOM. Pure: it imports
// the theme presets' `SWATCHES` and `time.js`' `isTime` only, has no DOM, no storage, no clock, logs nothing and never writes. Every user string
// stays a string here: the dialog puts it in the page with `textContent` or as an attribute value.
//
//   TASK_WORDS                  every sentence the dialog shows (frozen; tests import them instead of copying; a later version changes one here only)
//   sizeOf(bytes)               a file's size for a row: `512 B`, `12 KB`, `3.4 MB`
//   controlValues(view)         what the controls get at open: { title, due, description, color, kind, dueTime, endTime, location }
//   timeValue(v)                a time control's value cut to `HH:MM` (a value with seconds is cut), else ''
//   changedFields(snapshot, values)  the fields whose control value differs from the snapshot: { title?, due?, description?, color?, kind?, dueTime?, endTime?, location? }
//   titleError(values)          TASK_WORDS.titleNeeded (eventTitleNeeded for an event) for an empty (trimmed) title, else null
//   eventError(values, snapshot)  { field: 'due' | 'start', text } for an event without a date or with an end and no start, else null
//
// The snapshot is what the controls hold right after the open assigned them (the dialog reads it back from the controls: a color input turns `#abc` into
// `#aabbcc`, a date input turns an invalid date into ''), so an untouched field is never written. A TypeError names the function and the argument, never a value.
//
// It must never: hold a data URL, a file id or a URL, or put a stored value in an error message.

import { SWATCHES } from '../theme/presets.js';
import { isTime } from '../core/time.js';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';

/**
 * Every sentence of the task dialog. `removeFile(name)` and `keepFile(name)` are the labels of a row's ✕ and ↶ button; a name is the shown one (never a stored
 * value that is not a string). `taskColor` is the color input's `aria-label`.
 */
export const TASK_WORDS = Object.freeze({
  // the title of each mode
  newTitle: 'New task',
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
  startNeeded: 'Add a start time, or clear the end time.',
  eventTitleNeeded: 'Give the event a title.',
  eventColor: 'Event color',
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
 * task), `dueTime` and `endTime` (a stored `HH:MM`, else '': a stored `9:30` shows empty and, untouched, is never sent) and `location` ('' for none). `view` is
 * an item view; a TypeError otherwise.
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
const EVENT_ONLY = ['dueTime', 'endTime'];

function checkValues(values, fn, name) {
  if (!isObj(values)) throw fail(fn, `${name} must be an object`);
  for (const f of FIELDS) if (typeof values[f] !== 'string') throw fail(fn, `${name}.${f} must be a string`);
  if (values.kind !== 'task' && values.kind !== 'event') throw fail(fn, `${name}.kind must be task or event`);
}

/**
 * The fields whose control value differs from the snapshot, as a frozen `{ title?, due?, description?, color?, kind?, dueTime?, endTime?, location? }` holding
 * the new values. The title is compared trimmed on both sides and sent trimmed; due, description, color and kind are compared as they are (`kind` with the
 * snapshot's, `controlValues`' view kind, never the raw stored one: an item of an unknown kind whose segment ends on Task sends no `kind`, §4.2). **The event
 * fields (`dueTime`, `endTime`, `location`) are sent only when `values.kind` is `event`**: a task's hidden event fields are never written. The location is
 * compared trimmed on both sides and sent trimmed. Equal values give `{}`: an untouched color, due or time is never sent.
 */
export function changedFields(snapshot, values) {
  checkValues(snapshot, 'changedFields', 'snapshot');
  checkValues(values, 'changedFields', 'values');
  const out = {};
  const title = values.title.trim();
  if (title !== snapshot.title.trim()) out.title = title;
  for (const f of ['due', 'description', 'color', 'kind']) if (values[f] !== snapshot[f]) out[f] = values[f];
  if (values.kind === 'event') {
    for (const f of EVENT_ONLY) if (values[f] !== snapshot[f]) out[f] = values[f];
    const location = values.location.trim();
    if (location !== snapshot.location.trim()) out.location = location;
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
