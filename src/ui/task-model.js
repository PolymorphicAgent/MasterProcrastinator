// src/ui/task-model.js (v1.3.7, item 8; roadmap sections 4.4 and 7): everything the task dialog decides that needs no DOM. Pure: it imports
// `schema.js`'s `PLACE_IDS_MAX` and the theme presets' `SWATCHES` only, has no DOM, no storage, no clock, logs nothing and never writes. Every user string
// stays a string here: the dialog puts it in the page with `textContent` or as an attribute value.
//
//   TASK_WORDS                  every sentence the dialog shows (frozen; tests import them instead of copying; a later version changes one here only)
//   sizeOf(bytes)               a file's size for a row: `512 B`, `12 KB`, `3.4 MB`
//   controlValues(view)         what the controls get at open: { title, due, description, color }
//   changedFields(snapshot, values)  the fields whose control value differs from the snapshot: { title?, due?, description?, color? }
//   titleError(values)          TASK_WORDS.titleNeeded for an empty (trimmed) title, else null
//   topPlace(views)             { before: the first PLACE_IDS_MAX string ids of `views` in index order }: the place of a new task at the top
//
// The snapshot is what the controls hold right after the open assigned them (the dialog reads it back from the controls: a color input turns `#abc` into
// `#aabbcc`, a date input turns an invalid date into ''), so an untouched field is never written. A TypeError names the function and the argument, never a value.
//
// It must never: hold a data URL, a file id or a URL, or put a stored value in an error message.

import { PLACE_IDS_MAX } from '../core/schema.js';
import { SWATCHES } from '../theme/presets.js';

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
  noIcon: 'No icon',
  newBadge: 'new',
  removedOnSave: 'removed on Save',
  // the error under the fields
  titleNeeded: 'Give the task a title.',
  // the question after a save whose task another tab deleted
  questionTitle: 'This task was deleted',
  questionText: 'Another tab deleted this task while you were editing it. Save your changes as a new task, or discard them.',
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
 * holds a color: the dialog never writes it unless the user changes it). `view` is an item view; a TypeError otherwise.
 */
export function controlValues(view) {
  if (!isObj(view)) throw fail('controlValues', 'view must be an object');
  return Object.freeze({
    title: typeof view.title === 'string' ? view.title : '',
    due: typeof view.due === 'string' ? view.due : '',
    description: typeof view.description === 'string' ? view.description : '',
    color: typeof view.color === 'string' && view.color !== '' ? view.color : SWATCHES[0].value,
  });
}

const FIELDS = ['title', 'due', 'description', 'color'];

function checkValues(values, fn, name) {
  if (!isObj(values)) throw fail(fn, `${name} must be an object`);
  for (const f of FIELDS) if (typeof values[f] !== 'string') throw fail(fn, `${name}.${f} must be a string`);
}

/**
 * The fields whose control value differs from the snapshot, as a frozen `{ title?, due?, description?, color? }` holding the new values. The title is
 * compared trimmed on both sides and sent trimmed; the other three are compared as they are. Equal values give `{}`: an untouched color or due is never sent.
 */
export function changedFields(snapshot, values) {
  checkValues(snapshot, 'changedFields', 'snapshot');
  checkValues(values, 'changedFields', 'values');
  const out = {};
  const title = values.title.trim();
  if (title !== snapshot.title.trim()) out.title = title;
  for (const f of ['due', 'description', 'color']) if (values[f] !== snapshot[f]) out[f] = values[f];
  return Object.freeze(out);
}

/** `TASK_WORDS.titleNeeded` for a title that is empty once trimmed, else null. */
export function titleError(values) {
  if (!isObj(values) || typeof values.title !== 'string') throw fail('titleError', 'values.title must be a string');
  return values.title.trim() === '' ? TASK_WORDS.titleNeeded : null;
}

/**
 * The place of a new task at the top of the list, `moveInList`'s format: `{ before }` holds the first PLACE_IDS_MAX string ids of `views`, in the order given
 * (the store's index order). A view without a string id is skipped. Frozen.
 */
export function topPlace(views) {
  if (!Array.isArray(views)) throw fail('topPlace', 'views must be an array');
  const before = [];
  for (const view of views) {
    if (before.length >= PLACE_IDS_MAX) break;
    if (isObj(view) && typeof view.id === 'string' && view.id !== '') before.push(view.id);
  }
  return Object.freeze({ before: Object.freeze(before) });
}
