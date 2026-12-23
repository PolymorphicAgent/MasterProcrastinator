// src/ui/dialog-task.js (v1.3.7, items 10 to 14; v1.4.2 item 6: `insert`; roadmap sections 4.4 and 7; F3's `#dlgTask`): the task dialog of the new app, in three modes: `new`, `edit` and
// `view` (read-only, for a task that can't be changed here). It builds the form, stages every file change in memory until Save (B9), saves through the one
// sequence of src/core/tasksave.js (`saveTask`) and says what happened as a toast with an Undo (actions.js' `report`).
//
//   const handle = openTaskDialog(document, { store, raster, report, view, reason, kind, today, insert, save, dialogs, cache });
//   taskDialogState()   frozen { open: 'new' | 'edit' | 'view' | null, saving }
//
// `view` is an item view for Edit and View (null for New); `reason` is `editReason(view, ...)`: a string opens the read-only view mode with that text, null
// opens Edit. `kind: 'event'` with `today` (a `YYYY-MM-DD` the page passes) opens New with the Event segment pressed and the date set to `today`, after the
// snapshot is taken, so `kind` and `due` differ from it and are sent (v1.4.0, ＋ Event). `insert: { place, position }` (v1.4.2, New only: a TypeError with a `view`) is an insert line's: `place` holds the string ids
// `before` and `after` (each at most PLACE_IDS_MAX), `position` a positive integer; the heading becomes `New task at position N` (`New event at position N` while Event is pressed) and the one `new` save
// sends a copy of `place` in place of `{ top: true }`. Save as new (an edit whose item another tab deleted) still sends `{ top: true }`. `report(result, action, title, undo)` is actions.js'. `save` (default `saveTask`), `dialogs` (`{ openDialog, topDialog }`) and `cache` (default
// `createBlobCache`) are test seams. One dialog at a time: a call while one is open returns that one's handle (dialogs.js' `{ element, body, result, close,
// setBusy }; its `close` also forgets the dialog in the same synchronous step, so an open right after it makes a new one). The handle's `result` settles when the dialog closes.
//
// **The snapshot** is what the title, date, description and color controls hold right after the open assigned them (a color input turns `#abc` into
// `#aabbcc`, a date input turns an invalid date into ''), read back; **the changed fields** are those whose control now differs from it (task-model.js), so an
// untouched field is never written. **Staged** things (a chosen icon file or the icon's removal, chosen attachment files, the ids of stored attachments marked
// for removal) live in this closure only; Cancel, Esc and ✕ drop them. A staged file is shown through the dialog's own blob cache under a preview key (a
// `newFileId()` that is never written anywhere), so a stored and a staged file are shown by one rule: the pictures and download links come from file handles and
// card.js' `showFile` and `filePill`, and this module holds no URL string.
//
// **The kinds** (v1.4.0, item 12): a `Task | Event` segment right under the Title (the Title keeps the first focus). The controls of the other kind are `hidden`, never
// cleared: Location, `to` and the end time are the event's, the Icon field is `task-only`, and the dialog's `data-kind` says which is pressed. A hidden control writes nothing:
// `changedFields` sends `endTime` and `location` only for an event, and the staged icon only for a task. The title follows the pressed kind (the heading the dialog names with
// `aria-labelledby`). Save checks `titleError` and `eventError` together and shows every error under its control, the focus going to the first bad one.
//
// **The time and Remind me** (v1.4.1, item 9): the time row is both kinds' (a task's `Due time (optional)` is `dueTime`, the `to` and the end input are the event's), and
// both kinds get **Remind me** under the time's error: two presets (1 day, 1 hour), a chip with a `×` per other lead time and a custom amount and unit with `＋ Add`.
// The dialog keeps one frozen lead list (`leads`, task-model.js' `addLead` and `removeLead`; a refusal's sentence is in `rem-note`); the box is patched in place, never
// rebuilt, so a focused control stays put. A typed amount that was not added is not saved. Save checks `titleError`, `eventError` and `taskTimeError`; only changed fields
// are sent (an untouched `dueTime` or list is never written, and a New dialog left alone sends neither).
//
// **A Save attempt** (Save, Enter in the title or date, Ctrl+Enter, or Save as new) sets one in-flight flag and `setBusy(true)` in the same synchronous step,
// so a second one does nothing (B10); the flag is cleared on every exit that keeps the dialog open. A written result closes the dialog and reports `Saved` or
// `Added` with an Undo; `missing` (the task was deleted elsewhere) asks Save as new or Discard; anything else is an error toast in the dialog with the draft kept.
//
// **The saved tiles** (v1.4.4, item 9; New and Edit, not built in View): the Color field (full width) has the saved colors and **+ Save current**, the Icon field
// the saved icons and **+ Save current** (the rows are tiles.js', what they show is tile-model.js', every write is core/tiles.js'). A color pick is a pick of the
// input; an icon pick stages `{ id }`, a file that is already stored. One tile call runs at a time; a Save pressed while one runs is busy at once and reads
// the staged values when the call is done. The rows follow the store's `change` for `mp.tiles`, never ahead of a write, and stop when the dialog closes.
//
// **The defaults** (v1.4.4, item 10; every New, never Edit or Save as new): read once at open and applied after the snapshot, so they are sent. A default
// icon never stops a save: it is left out when file storage is down or its file can't be read, and a save it makes fail is sent once more without it.
// **Use theme color** drops the default color for this one task.
//
// The sources of the rows are `cardModel(view).attachments`: a name (the model's default for a missing one), a file id only when the model gives one, and the
// raw reference only for its string `id` in `removeIds`. No data URL, no JSON of the item and no stored string ever reaches an attribute or an id.
//
// It must never: use an HTML sink, make a URL or read a file's bytes, open a tab, name a storage API, log, call `alert`, `confirm` or `prompt`, put a stored
// value in an id, a selector or an IDREF (ids come from a counter), or write anything itself (`saveTask` does, and core/tiles.js for the saved tiles).

import { createBlobCache } from '../core/blobs.js';
import { newFileId } from '../core/ids.js';
import { KEYS, PLACE_IDS_MAX, hex6 } from '../core/schema.js';
import { saveTask } from '../core/tasksave.js';
import { removeColorTile, removeIconTile, restoreColorTile, restoreIconTile, saveColorTile, saveIconTile } from '../core/tiles.js';
import { undoAdd, undoUpdates } from '../core/undo.js';
import { filePill, showFile } from './card.js';
import { openDialog, topDialog } from './dialogs.js';
import { WORDS, cardModel, resultText } from './list-model.js';
import { createSelect } from './select.js';
import {
  TASK_WORDS as W, LEAD_PRESETS, LEAD_UNITS, addLead, changedFields, controlValues, eventError, leadLabel, leadOf, removeLead, sizeOf, taskTimeError, timeValue, titleError,
} from './task-model.js';
import { TILE_WORDS as T, defaultsShown, tileText, tilesShown } from './tile-model.js';
import { createTileRow } from './tiles.js';
import { showToast } from './toasts.js';

const typeError = (what) => new TypeError(`openTaskDialog: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (err) => setTimeout(() => { throw err; }, 0);
/** A save that ended because of the icon's file: the untouched default icon is dropped and the request sent once more (v1.4.4, item 10). */
const refusesIcon = (result) => (result.status === 'refused' && (result.reason === 'file-gone' || result.reason === 'files')) || (result.status === 'failed' && result.stage === 'look');

/** The rows never show a due label: any valid date will do for `cardModel`. */
const NO_DAY = '2000-01-01';

let counter = 0;
/** The one open dialog: { mode, handle, saving } or null. */
let current = null;

/** The state of the task dialog for specs: frozen `{ open, saving }`. */
export function taskDialogState() {
  return Object.freeze({ open: current === null ? null : current.mode, saving: current !== null && current.saving });
}

const REASON_FALLBACK = WORDS.failed;

function el(doc, tag, className = '', text = null) {
  const e = doc.createElement(tag);
  if (className !== '') e.className = className;
  if (text !== null) e.textContent = text;
  return e;
}

function button(doc, label, className = 'ghost-btn small') {
  const b = el(doc, 'button', className, label);
  b.type = 'button';
  return b;
}

/** A label caption: a `span` that holds the text (and, for the description, the `small` note). */
function caption(doc, text, id = null) {
  const s = el(doc, 'span', '', text);
  if (id !== null) s.id = id;
  return s;
}

/** `insert: { place, position }` (v1.4.2, item 6): an insert line's place (`before` and `after`, arrays of at most PLACE_IDS_MAX strings) and the position the heading names. */
function checkInsert(insert) {
  if (!isObj(insert)) throw typeError('insert must be an object');
  const { place, position } = insert;
  if (!isObj(place)) throw typeError('insert.place must be an object');
  for (const side of ['before', 'after']) {
    const list = place[side];
    if (!Array.isArray(list) || list.some((id) => typeof id !== 'string')) throw typeError(`insert.place.${side} must be an array of strings`);
    if (list.length > PLACE_IDS_MAX) throw typeError(`insert.place.${side} holds too many ids`);
  }
  if (!Number.isSafeInteger(position) || position < 1) throw typeError('insert.position must be a positive integer');
}

const composing = (e) => e.isComposing === true || e.keyCode === 229;

export function openTaskDialog(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const {
    store, raster, report, view = null, reason = null, kind: openKind, today, insert, save = saveTask, dialogs = { openDialog: (d, o) => openDialog(d, o), topDialog }, cache = createBlobCache,
  } = options;
  if (!isObj(store) || ['tasks', 'state', 'fileStore', 'group', 'on', 'mutateKey', 'run', 'track'].some((n) => typeof store[n] !== 'function')) {
    throw typeError('store must be a store');
  }
  if (!isObj(raster)) throw typeError('raster must be a rasterizer');
  if (typeof report !== 'function') throw typeError('report must be a function');
  if (view !== null && !isObj(view)) throw typeError('view must be an item view or null');
  if (reason !== null && typeof reason !== 'string') throw typeError('reason must be a string or null');
  if (view === null && reason !== null) throw typeError('reason needs a view');
  if (openKind !== undefined && openKind !== 'task' && openKind !== 'event') throw typeError('kind must be task or event');
  if (openKind !== undefined && view !== null) throw typeError('kind needs a New dialog');
  if (today !== undefined && typeof today !== 'string') throw typeError('today must be a date string');
  if (insert !== undefined && view !== null) throw typeError('insert needs a New dialog');
  if (insert !== undefined) checkInsert(insert);
  if (typeof save !== 'function') throw typeError('save must be a function');
  if (!isObj(dialogs) || typeof dialogs.openDialog !== 'function' || typeof dialogs.topDialog !== 'function') throw typeError('dialogs must have openDialog and topDialog');
  if (typeof cache !== 'function') throw typeError('cache must be a function');
  if (current !== null) return current.handle;

  // ---------- what the dialog is about ----------
  const filesUp = () => store.state().files === 'available';
  const model = view === null ? null : cardModel(view, { today: NO_DAY, now: Date.now(), files: filesUp() });
  let mode = view === null ? 'new' : reason === null ? 'edit' : 'view';
  let shownReason = reason;
  /** The source of an edit: { id, index, json }, taken now from the fresh view (item 3's itemJSON). */
  let source = null;
  if (mode === 'edit') {
    source = { id: model.id, index: view.index, json: typeof store.itemJSON === 'function' ? store.itemJSON(view.index) : null, shared: false };
    // An id that more than one item holds (only its first occurrence opens editable) must not later name its twin: such an edit carries the JSON too.
    if (source.id !== null) source.shared = store.tasks().views.filter((v) => v.id === source.id).length > 1;
    if (source.json === null) {
      mode = 'view';
      shownReason = REASON_FALLBACK;
    }
  }
  const editable = mode !== 'view';
  /** The insert line's place, copied now so the caller's object is never sent or kept; `null` without `insert` (the new item then goes to the top). */
  const insertPlace = insert === undefined ? null : { before: [...insert.place.before], after: [...insert.place.after] };
  const n = ++counter;

  // ---------- the controls ----------
  const grid = el(doc, 'div', 'fgrid');

  const titleInput = el(doc, 'input');
  titleInput.type = 'text';
  titleInput.placeholder = W.titlePlaceholder;
  const titleLabel = el(doc, 'label', 'field span2');
  titleLabel.append(caption(doc, W.title), titleInput);

  const dateInput = el(doc, 'input');
  dateInput.type = 'date';
  const dateLabel = el(doc, 'label', 'field');
  const dateCaption = caption(doc, W.due);
  dateLabel.append(dateCaption, dateInput);

  // The kind segment: two toggle buttons, right under the Title and its error (the Title keeps the first focus).
  const seg = el(doc, 'div', 'seg span2');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', W.kindGroup);
  const taskKindBtn = button(doc, W.kindTask, '');
  const eventKindBtn = button(doc, W.kindEvent, '');
  seg.append(taskKindBtn, eventKindBtn);

  // The event-only controls: Location, and the time row `Starts at [time] to [time]` (an empty time means none).
  const locationInput = el(doc, 'input');
  locationInput.type = 'text';
  locationInput.placeholder = W.locationPlaceholder;
  const locationLabel = el(doc, 'label', 'field span2 ev-only');
  locationLabel.append(caption(doc, W.location), locationInput);
  // The time row is both kinds' (v1.4.1): an event's `Starts at [start] to [end]`, a task's `Due time (optional) [time]` (the one input is `dueTime` for both; the
  // `to` and the end input are the event's).
  const timeLabelId = `task-time-label-${n}`;
  const timeField = el(doc, 'div', 'field span2');
  timeField.setAttribute('role', 'group');
  timeField.setAttribute('aria-labelledby', timeLabelId);
  const startInput = el(doc, 'input');
  startInput.type = 'time';
  startInput.setAttribute('aria-label', W.startTime);
  const endInput = el(doc, 'input');
  endInput.type = 'time';
  endInput.setAttribute('aria-label', W.endTime);
  const timeTo = el(doc, 'span', 'time-to', W.to);
  const timeRow = el(doc, 'div', 'row-inline time-row');
  timeRow.append(startInput, timeTo, endInput);
  const timeCaption = caption(doc, W.startsAt, timeLabelId);
  timeField.append(timeCaption, timeRow);

  // Remind me (v1.4.1, both kinds): the presets, a chip per other lead time, a custom amount and unit. The lead list is `leads` below; the box is patched in place.
  const remLabelId = `task-rem-label-${n}`;
  const remHintId = `task-rem-hint-${n}`;
  const remNoteId = `task-rem-note-${n}`;
  const remField = el(doc, 'div', 'field span2');
  remField.setAttribute('role', 'group');
  remField.setAttribute('aria-labelledby', remLabelId);
  remField.setAttribute('aria-describedby', remHintId);
  const remCaption = caption(doc, `${W.remindMe} `, remLabelId);
  remCaption.append(el(doc, 'small', '', W.remindHint));
  const remBox = el(doc, 'div', 'rem-box');
  /** minutes -> the preset's checkbox. */
  const presetBoxes = new Map();
  for (const m of LEAD_PRESETS) {
    const cb = el(doc, 'input');
    cb.type = 'checkbox';
    const opt = el(doc, 'label', 'rem-opt');
    opt.append(cb, leadLabel(m));
    presetBoxes.set(m, cb);
    remBox.append(opt);
  }
  const remCustom = el(doc, 'span', 'rem-custom');
  const amountInput = el(doc, 'input');
  amountInput.type = 'number';
  amountInput.value = '30';
  amountInput.setAttribute('min', '1');
  amountInput.setAttribute('step', '1');
  amountInput.setAttribute('aria-label', W.customAmount);
  const unitSelect = createSelect(doc, {
    options: [{ value: 'minutes', label: W.unitMinutes }, { value: 'hours', label: W.unitHours }, { value: 'days', label: W.unitDays }], value: 'minutes', label: W.customUnit,
  });
  const addLeadBtn = button(doc, W.addLead);
  remCustom.append(el(doc, 'span', 'rem-lbl', W.customLead), amountInput, unitSelect, addLeadBtn);
  remBox.append(remCustom);
  const remNote = el(doc, 'p', 'rem-note');
  remNote.id = remNoteId;
  remNote.setAttribute('role', 'status');
  const remHint = el(doc, 'p', 'hint-line', W.remindLater);
  remHint.id = remHintId;
  remField.append(remCaption, remBox, remNote, remHint);

  const colorInput = el(doc, 'input');
  colorInput.type = 'color';
  colorInput.setAttribute('aria-label', W.taskColor);
  const colorField = el(doc, 'div', editable ? 'field span2' : 'field'); // v1.4.4: the saved colors need the full width
  const colorRow = el(doc, 'div', 'row-inline');
  // An item without a color follows the theme, but a color input always shows a color: until the user picks one it says so.
  const colorNote = el(doc, 'span', 'task-color-note', W.themeColor);
  colorNote.id = `task-color-note-${n}`;
  colorRow.append(colorInput, colorNote);
  colorField.append(caption(doc, W.color), colorRow);

  const iconLabelId = `task-icon-label-${n}`;
  const iconField = el(doc, 'div', 'field span2 task-only');
  iconField.setAttribute('role', 'group');
  iconField.setAttribute('aria-labelledby', iconLabelId);
  const iconImg = el(doc, 'img', 'task-icon');
  iconImg.alt = '';
  const iconCaption = el(doc, 'span', 'task-icon-caption');
  iconCaption.id = `task-icon-caption-${n}`; // describes + Save current while there is no icon to save
  const uploadBtn = button(doc, W.upload);
  const removeIconBtn = button(doc, W.removeIcon);
  const iconInput = el(doc, 'input');
  iconInput.type = 'file';
  iconInput.accept = 'image/*';
  iconInput.hidden = true;
  const iconRow = el(doc, 'div', 'row-inline');
  iconRow.append(iconImg, iconCaption);
  if (editable) iconRow.append(uploadBtn, removeIconBtn, iconInput);
  iconField.append(caption(doc, W.icon, iconLabelId), iconRow);
  // v1.4.4: why the saved icons can't be used (file storage down), and how a tile is removed (its own row: an event hides the Icon field).
  const iconsHint = el(doc, 'p', 'hint-line', T.iconsDown);
  iconsHint.id = `task-icons-hint-${n}`;
  iconsHint.hidden = true;
  const tilesHint = el(doc, 'p', 'hint-line span2', T.hint);
  tilesHint.hidden = true;
  if (editable) iconField.append(iconsHint);

  const descInput = el(doc, 'textarea');
  descInput.rows = 4;
  descInput.placeholder = W.descriptionPlaceholder;
  const descLabel = el(doc, 'label', 'field span2');
  const descCaption = caption(doc, `${W.description} `);
  if (mode !== 'view') descCaption.append(el(doc, 'small', '', W.markdown));
  descLabel.append(descCaption, descInput);

  const filesLabelId = `task-files-label-${n}`;
  const filesField = el(doc, 'div', 'field span2');
  filesField.setAttribute('role', 'group');
  filesField.setAttribute('aria-labelledby', filesLabelId);
  const filesList = el(doc, 'ul', 'task-files');
  const addFilesBtn = button(doc, W.addFiles);
  const filesInput = el(doc, 'input');
  filesInput.type = 'file';
  filesInput.multiple = true;
  filesInput.hidden = true;
  filesField.append(caption(doc, W.attachments, filesLabelId), filesList);
  const filesHintId = `task-files-hint-${n}`;
  const filesHint = el(doc, 'p', 'hint-line', WORDS.filesDown);
  filesHint.id = filesHintId;
  filesHint.hidden = true;
  if (editable) {
    const addRow = el(doc, 'div', 'row-inline');
    addRow.append(addFilesBtn, filesInput, filesHint);
    filesField.append(addRow);
  }

  // The title's error sits right under the Title field (the body scrolls: an error below the attachments is out of sight).
  const errorP = el(doc, 'p', 'task-error span2');
  errorP.id = `task-error-${n}`;
  errorP.setAttribute('role', 'alert');
  errorP.hidden = true;

  // The date's and the times' errors are siblings after their field, never inside a label (an error would become part of the input's name).
  const dateErrorP = el(doc, 'p', 'task-error span2');
  dateErrorP.id = `task-date-error-${n}`;
  dateErrorP.setAttribute('role', 'alert');
  dateErrorP.hidden = true;
  const timeErrorP = el(doc, 'p', 'task-error span2');
  timeErrorP.id = `task-time-error-${n}`;
  timeErrorP.setAttribute('role', 'alert');
  timeErrorP.hidden = true;

  grid.append(titleLabel, errorP, seg, locationLabel, dateLabel, dateErrorP, timeField, timeErrorP, remField, colorField, iconField);
  if (editable) grid.append(tilesHint);
  grid.append(descLabel, filesField);

  const content = [];
  let reasonP = null;
  if (mode === 'view') {
    reasonP = el(doc, 'p', 'task-reason', shownReason);
    reasonP.id = `task-reason-${n}`;
    content.push(reasonP);
  }
  content.push(grid);

  // The values: the controls get them first, and what they hold now is the snapshot.
  const values = controlValues(view === null ? {} : view);
  titleInput.value = values.title;
  dateInput.value = values.due;
  descInput.value = values.description;
  colorInput.value = values.color;
  locationInput.value = values.location;
  startInput.value = values.dueTime;
  endInput.value = values.endTime;
  /** The pressed kind: the item's (`'task'` for an unknown kind), or New's. */
  let kind = values.kind;
  /** The lead list the screen shows: a frozen ascending list, replaced (never changed) by `addLead` and `removeLead`; the snapshot keeps the first one. */
  let leads = values.reminders;
  const readValues = () => ({
    title: titleInput.value, due: dateInput.value, description: descInput.value, color: colorInput.value, kind, dueTime: timeValue(startInput.value), endTime: timeValue(endInput.value), location: locationInput.value,
    reminders: leads,
  });
  const snapshot = readValues();
  // ＋ Event: Event pressed and the date set to today, after the snapshot, so `kind` and `due` are sent. No time is prefilled.
  if (view === null && openKind === 'event') {
    kind = 'event';
    dateInput.value = typeof today === 'string' ? today : '';
  }
  // `colorTouched`: the user picked a color (any pick, even the one shown). An item with no stored color gets it written then, whatever the value.
  const hasColor = view !== null && typeof view.color === 'string' && view.color !== '';
  let colorTouched = false;
  // v1.4.4 (item 10): a New starts with the defaults, applied after the snapshot so that they are sent.
  const defaults = view === null ? defaultsShown(store.group(KEYS.settings)) : null;
  const openedWithColor = defaults !== null && defaults.color !== null;
  if (openedWithColor) {
    colorInput.value = defaults.color;
    colorTouched = true;
  }
  const useThemeBtn = openedWithColor ? button(doc, T.useTheme) : null;
  /** Redraws the tile rows from the store and the controls; nothing until the rows are built (never in View). */
  let drawTiles = () => {};
  const showColorNote = () => {
    colorNote.hidden = hasColor || colorTouched;
    if (colorNote.hidden) colorInput.removeAttribute('aria-describedby');
    else colorInput.setAttribute('aria-describedby', colorNote.id);
    if (useThemeBtn !== null) useThemeBtn.hidden = !colorTouched;
    drawTiles();
  };
  showColorNote();
  /** The fields to write now: the changed ones, plus the color when the user picked one for an item that had none (even the shown value). */
  const fieldsNow = (now) => {
    const fields = changedFields(snapshot, now);
    return colorTouched && !hasColor && fields.color === undefined ? Object.freeze({ ...fields, color: now.color }) : fields;
  };
  if (!editable) {
    titleInput.readOnly = true;
    dateInput.readOnly = true;
    locationInput.readOnly = true;
    startInput.readOnly = true;
    endInput.readOnly = true;
    for (const cb of presetBoxes.values()) cb.disabled = true;
    remCustom.hidden = true;
    for (const b of [taskKindBtn, eventKindBtn]) {
      b.disabled = true;
      b.title = shownReason;
    }
    descInput.readOnly = true;
    colorInput.disabled = true;
  }

  // ---------- the files: the dialog's own blob cache ----------
  /** preview key -> the record a staged file is shown through. */
  const records = new Map();
  const fileCache = cache({
    readRecord: (id) => {
      if (records.has(id)) return Promise.resolve(records.get(id));
      const fileStore = store.fileStore();
      return fileStore === null ? Promise.reject(new Error('files')) : fileStore.get(id);
    },
    raster,
  });
  const scope = fileCache.scope();
  const handleOf = (id) => Promise.resolve(scope.file(id)).then((h) => h, () => null);

  // ---------- the staged changes ----------
  const staged = {
    icon: null, // { key, file } (a chosen file), { id } (a file already stored: a saved tile or the default, v1.4.4) or null
    iconRemoved: false,
    files: [], // [{ key, file, li }]
    removeIds: new Set(),
  };
  const storedIcon = view !== null && typeof view.iconId === 'string' && view.iconId !== '';
  const hasInlineIcon = view !== null && model.inlineIcon;
  let inflight = false;
  let iconToken = 0;

  function stage(key, file) {
    records.set(key, { id: key, blob: file, name: typeof file.name === 'string' ? file.name : '', type: typeof file.type === 'string' ? file.type : '' });
  }

  /** True while the staged icon is the default nobody has touched: any pick ends it. */
  let fromDefault = false;

  /** Forget the staged icon (a chosen file's preview goes with it); the item's stored icon, if any, is the current one again. */
  function dropStagedIcon() {
    if (staged.icon !== null && staged.icon.file !== undefined) records.delete(staged.icon.key);
    staged.icon = null;
    fromDefault = false;
  }

  /** The icon a Save would leave and a tile could be made of: `{ blob }`, `{ id }` or null. */
  function currentIcon() {
    if (staged.icon !== null) return staged.icon.file !== undefined ? { blob: staged.icon.file } : { id: staged.icon.id };
    return storedIcon && !staged.iconRemoved && model.iconId !== null ? { id: model.iconId } : null;
  }

  function renderIcon() {
    const token = ++iconToken;
    const isCurrent = () => token === iconToken;
    let handle = null;
    let text = W.noIcon;
    if (staged.icon !== null && staged.icon.file !== undefined) {
      text = staged.icon.file.name || WORDS.fileName;
      handle = handleOf(staged.icon.key);
    } else if (staged.icon !== null) {
      text = fromDefault ? T.defaultIconCaption : T.savedIconCaption;
      handle = handleOf(staged.icon.id);
    } else if (storedIcon && !staged.iconRemoved) {
      text = W.currentIcon;
      handle = model.iconId === null ? null : handleOf(model.iconId);
    } else if (hasInlineIcon) {
      text = W.iconNotShown; // the picture is not in storage yet: the placeholder is not the task's icon
    }
    iconCaption.textContent = text;
    if (handle === null) showFile(iconImg, null);
    else handle.then((h) => showFile(iconImg, h, { rasterize: true, isCurrent }));
    if (editable) {
      const something = staged.icon !== null || storedIcon;
      removeIconBtn.hidden = !something;
      removeIconBtn.textContent = staged.iconRemoved ? W.keepIcon : W.removeIcon;
    }
    drawTiles();
  }

  function filesRefusal() {
    const down = !filesUp();
    filesHint.hidden = !down; // the reason is on the page, not only in a tooltip and the description
    for (const b of [uploadBtn, addFilesBtn]) {
      if (down) {
        b.setAttribute('aria-disabled', 'true');
        b.title = WORDS.filesDown;
        b.setAttribute('aria-describedby', filesHintId);
      } else {
        b.removeAttribute('aria-disabled');
        b.removeAttribute('title');
        b.removeAttribute('aria-describedby');
      }
    }
    return down;
  }

  /** A row (`li`) -> its ✕ or ↶ button, for the focus move when a staged row goes. */
  const rowButtons = new Map();

  /** Stored file id -> the `show(removing)` of every row that holds a reference with that id. */
  const rowsById = new Map();

  /** A stored attachment's row; `index` pairs `model.attachments` with the view's references. */
  function storedRow(att, index) {
    const li = el(doc, 'li', 'task-file');
    let pill = filePill(doc, att, att.inline ? 'inline' : att.fileId === null ? 'unavailable' : 'pending');
    li.append(pill);
    if (!att.inline && att.fileId !== null) {
      const settle = (from) => {
        if (pill.parentNode === null || pill.parentNode === undefined) return;
        const next = filePill(doc, att, from);
        pill.replaceWith(next);
        pill = next;
      };
      handleOf(att.fileId).then((h) => settle(h === null ? 'unavailable' : h));
    }
    const ref = view.attachments[index];
    const id = isObj(ref) && typeof ref.id === 'string' && ref.id !== '' ? ref.id : null;
    if (editable && id !== null) {
      const note = el(doc, 'span', 'task-file-note', W.removedOnSave);
      note.hidden = true;
      const toggle = button(doc, '✕', 'ghost-btn small icon-btn');
      toggle.setAttribute('aria-label', W.removeFile(att.name));
      // Staging is by file id and the store removes every reference with that id, so rows that share an id show one state: a click marks them all.
      const show = (removing) => {
        li.classList.toggle('removing', removing);
        note.hidden = !removing;
        toggle.textContent = removing ? '↶' : '✕';
        toggle.setAttribute('aria-label', removing ? W.keepFile(att.name) : W.removeFile(att.name));
      };
      if (!rowsById.has(id)) rowsById.set(id, []);
      rowsById.get(id).push(show);
      toggle.addEventListener('click', () => {
        if (inflight || toggle.getAttribute('aria-disabled') === 'true') return;
        const removing = !staged.removeIds.has(id);
        if (removing) staged.removeIds.add(id);
        else staged.removeIds.delete(id);
        for (const showRow of rowsById.get(id)) showRow(removing);
      });
      li.append(note, toggle);
      rowButtons.set(li, toggle);
    }
    return li;
  }

  function stagedRow(entry) {
    const { key, file } = entry;
    const name = file.name || WORDS.fileName;
    const li = el(doc, 'li', 'task-file new');
    const pic = el(doc, 'img', 'task-file-pic');
    pic.alt = '';
    showFile(pic, null);
    handleOf(key).then((h) => showFile(pic, h));
    li.append(pic, el(doc, 'span', 'task-file-name', name), el(doc, 'span', 'task-file-size', sizeOf(file.size)), el(doc, 'span', 'task-file-badge', W.newBadge));
    const drop = button(doc, '✕', 'ghost-btn small icon-btn');
    drop.setAttribute('aria-label', W.removeFile(name));
    drop.addEventListener('click', () => {
      if (inflight) return;
      // the row and its focused button go: the focus moves to the next row's button, else the previous row's, else Add files…
      const rows = [...filesList.children];
      const at = rows.indexOf(li);
      const near = [...rows.slice(at + 1), ...rows.slice(0, at).reverse()].find((r) => rowButtons.has(r));
      staged.files = staged.files.filter((f) => f !== entry);
      records.delete(key);
      rowButtons.delete(li);
      li.remove();
      (near === undefined ? addFilesBtn : rowButtons.get(near)).focus();
      filesList.hidden = filesList.children.length === 0;
    });
    li.append(drop);
    rowButtons.set(li, drop);
    return li;
  }

  if (view !== null) model.attachments.forEach((att, i) => filesList.append(storedRow(att, i)));
  filesList.hidden = filesList.children.length === 0;
  // The default icon (item 10): left out without a word when file storage is down or its file can't be read.
  if (defaults !== null && defaults.iconId !== null && filesUp()) {
    const id = defaults.iconId;
    staged.icon = { id };
    fromDefault = true;
    handleOf(id).then((h) => {
      if (h !== null || !fromDefault) return;
      dropStagedIcon();
      renderIcon();
    });
  }
  renderIcon();
  if (editable) filesRefusal();

  // ---------- the saved tiles (v1.4.4, item 9) ----------
  /** The running tile call (a removal or a + Save current), or null: one at a time. */
  let tileCall = null;
  /** The two rows and their + Save current; null in View. */
  let tileRows = null;

  const say = (text, kind = 'info', action = null) => showToast(doc, { text, kind, action });

  /** The toast of a tile call's result; `undo` is the removal's way back. */
  function sayTile(action, result, undo = null) {
    const t = tileText(action, result);
    if (t !== null) say(t.text, t.kind, t.undo && undo !== null ? { label: WORDS.undo, run: undo, undo: true } : null);
  }

  /** Run one tile call. `apply(result)` puts it into the draft and returns the Undo of a removal, else null. */
  function runTile(action, call, apply = () => null) {
    if (inflight || tileCall !== null) return;
    const running = (async () => {
      try {
        const result = await call();
        sayTile(action, result, apply(result));
      } catch (error) {
        say(WORDS.failed, 'error');
        throwLater(error);
      }
    })();
    tileCall = running;
    running.then(() => { tileCall = null; });
  }

  /** The Undo of a removal; the restored tile takes the focus only when the user hasn't moved on. */
  async function undoRemove(kind, removed) {
    try {
      const result = await (kind === 'color' ? restoreColorTile(store, removed) : restoreIconTile(store, removed));
      const { row, save: saveCurrent } = tileRows[kind];
      if (result.status === 'written' && row.element.isConnected) {
        const at = doc.activeElement;
        if (at === null || at === doc.body || at === saveCurrent || row.element.contains(at)) row.focusValue(removed.value);
      }
      sayTile('undoRemove', result);
    } catch (error) {
      throwLater(error);
    }
  }

  function removeTile(kind, value) {
    runTile(kind === 'color' ? 'removeColor' : 'removeIcon', () => (kind === 'color' ? removeColorTile(store, value) : removeIconTile(store, value)),
      (result) => (result.status === 'written' ? () => { undoRemove(kind, result.removed); } : null));
  }

  /** Why a control can't act (nothing is said while a Save is in flight: it does nothing). */
  const blockedSay = (reason) => {
    if (!inflight) say(reason);
  };

  /** Why + Save current (icon) can't act now, with the id of the sentence on the page that says it; null when it can. */
  function iconSaveBlock() {
    if (!filesUp()) return { reason: T.iconsDown, describedBy: iconsHint.id };
    return currentIcon() === null ? { reason: T.chooseIcon, describedBy: iconCaption.id } : null;
  }

  function saveCurrentColor() {
    runTile('saveColor', () => saveColorTile(store, colorInput.value));
  }

  function saveCurrentIcon() {
    if (inflight) return;
    const block = iconSaveBlock();
    if (block !== null) {
      say(block.reason);
      return;
    }
    const source = currentIcon();
    runTile('saveIcon', () => saveIconTile(store, source), (result) => {
      // the chosen file is a tile now: if it is still the chosen one, the task takes the tile's file, so Save puts no second copy
      if (result.status === 'written' && source.blob !== undefined && staged.icon !== null && staged.icon.file === source.blob) {
        dropStagedIcon();
        staged.icon = { id: result.id };
        renderIcon();
      }
      return null;
    });
  }

  function pickColor(color) {
    if (inflight) return;
    colorInput.value = color;
    colorTouched = true;
    showColorNote();
  }

  function pickIcon(id) {
    if (inflight) return;
    dropStagedIcon();
    staged.iconRemoved = false;
    // the stored icon's own tile takes the change back: there is nothing to write
    if (!(storedIcon && id === view.iconId)) staged.icon = { id };
    renderIcon();
  }

  function buildTiles() {
    const saveCurrentButton = (name, fn) => {
      const b = button(doc, T.saveCurrent);
      b.setAttribute('aria-label', name);
      b.addEventListener('click', fn);
      return b;
    };
    const tileRow = (kind, label, onPick, save) => createTileRow(doc, {
      kind, label, handleOf, onPick, onRemove: (value) => removeTile(kind, value), onBlocked: blockedSay, fallback: () => save.focus(),
    });
    const saveColorBtn = saveCurrentButton(T.saveCurrentColor, saveCurrentColor);
    const saveIconBtn = saveCurrentButton(T.saveCurrentIcon, saveCurrentIcon);
    const colors = tileRow('color', T.savedColors, pickColor, saveColorBtn);
    const icons = tileRow('icon', T.savedIcons, pickIcon, saveIconBtn);
    colorRow.append(colors.element, saveColorBtn);
    if (useThemeBtn !== null) {
      useThemeBtn.addEventListener('click', () => {
        if (inflight) return;
        colorInput.value = snapshot.color;
        colorTouched = false;
        showColorNote();
        colorInput.focus();
      });
      colorRow.append(useThemeBtn);
    }
    for (const node of [icons.element, saveIconBtn]) iconRow.insertBefore(node, uploadBtn);
    tileRows = { color: { row: colors, save: saveColorBtn }, icon: { row: icons, save: saveIconBtn } };

    drawTiles = () => {
      const shown = tilesShown(store.group(KEYS.tiles));
      // no color tile is pressed while the input only shows the theme's placeholder
      colors.draw({ values: shown.colors, pressed: colorNote.hidden ? hex6(colorInput.value) : null });
      const down = !filesUp();
      const icon = currentIcon();
      icons.draw({ values: shown.icons, pressed: icon?.id ?? null, blocked: down ? { reason: T.iconsDown, describedBy: iconsHint.id } : null });
      iconsHint.hidden = !down;
      const block = iconSaveBlock();
      if (block === null) {
        for (const name of ['aria-disabled', 'aria-describedby', 'title']) saveIconBtn.removeAttribute(name);
      } else {
        saveIconBtn.setAttribute('aria-disabled', 'true');
        saveIconBtn.setAttribute('aria-describedby', block.describedBy);
        saveIconBtn.setAttribute('title', block.reason);
      }
      tilesHint.hidden = !(shown.colors.length > 0 || (!iconField.hidden && shown.icons.length > 0));
    };
    drawTiles();
  }

  // ---------- saving ----------
  let handle;
  let saveBtn = null;

  const titleFor = () => {
    const t = { new: insert === undefined ? [W.newTitle, W.newEventTitle] : [W.newAtTitle(insert.position), W.newEventAtTitle(insert.position)], edit: [W.editTitle, W.editEventTitle], view: [W.viewTitle, W.viewEventTitle] }[mode];
    return kind === 'event' ? t[1] : t[0];
  };

  /** Show the pressed kind: the segment, the controls of the other kind `hidden` (never cleared), the date caption, the names, the dialog's `data-kind` and heading. */
  function applyKind() {
    const isEvent = kind === 'event';
    taskKindBtn.setAttribute('aria-pressed', String(!isEvent));
    eventKindBtn.setAttribute('aria-pressed', String(isEvent));
    locationLabel.hidden = !isEvent;
    // the time row is both kinds': the caption and the input's name follow the kind; `to` and the end input are the event's
    timeCaption.textContent = isEvent ? W.startsAt : W.dueTimeCaption;
    startInput.setAttribute('aria-label', isEvent ? W.startTime : W.dueTimeLabel);
    timeTo.hidden = !isEvent;
    endInput.hidden = !isEvent;
    iconField.hidden = isEvent;
    drawTiles(); // the tiles' hint counts the icons only while their field shows
    dateCaption.textContent = isEvent ? W.eventDate : W.due;
    colorInput.setAttribute('aria-label', isEvent ? W.eventColor : W.taskColor);
    if (isEvent) dateInput.setAttribute('aria-required', 'true');
    else dateInput.removeAttribute('aria-required');
    if (handle === undefined) return;
    handle.element.setAttribute('data-kind', kind);
    const id = handle.element.getAttribute('aria-labelledby');
    const heading = id === null || typeof doc.getElementById !== 'function' ? null : doc.getElementById(id);
    if (heading !== null && heading !== undefined) heading.textContent = titleFor();
  }
  applyKind();

  const setSaving = (on) => {
    inflight = on;
    if (current !== null) current.saving = on;
    if (saveBtn !== null) saveBtn.textContent = on ? W.saving : W.save;
  };

  /** An error `p` under its control: the text, `aria-invalid` and `aria-describedby` on the control. */
  function showFieldError(p, control, text) {
    p.textContent = text;
    p.hidden = false;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', p.id);
  }

  function clearFieldError(p, controls) {
    p.textContent = '';
    p.hidden = true;
    for (const c of controls) {
      c.removeAttribute('aria-invalid');
      c.removeAttribute('aria-describedby');
    }
  }

  const clearError = () => clearFieldError(errorP, [titleInput]);
  const clearDateError = () => clearFieldError(dateErrorP, [dateInput]);
  const clearTimeError = () => clearFieldError(timeErrorP, [startInput, endInput]);
  const clearErrors = () => {
    clearError();
    clearDateError();
    clearTimeError();
  };

  /** The files of a request: the staged icon (a file, or `{ id }` for a stored one) or its removal, and the staged attachments in order. */
  function stagedFiles() {
    const icon = staged.icon !== null ? staged.icon.file ?? { id: staged.icon.id } : staged.iconRemoved ? 'remove' : null;
    return {
      // an event has no Icon field (its badge replaces the picture): a staged icon change waits, hidden, and is written only for a task
      icon: kind === 'event' ? null : icon,
      attachments: staged.files.map((f) => f.file),
    };
  }

  const stagedAnything = () => (kind !== 'event' && (staged.icon !== null || staged.iconRemoved)) || staged.files.length > 0 || staged.removeIds.size > 0;

  /** The title of the item a written result names, from the fresh views. */
  function titleOf(result) {
    if (typeof result.id !== 'string') return '';
    const found = store.tasks().views.find((v) => v.id === result.id);
    return found === undefined ? '' : found.title;
  }

  function reportWritten(result, action) {
    const title = titleOf(result);
    const undo = action === 'add'
      ? { name: 'undoAdd', fn: () => undoAdd(store, result) }
      : { name: 'undoUpdates', fn: () => undoUpdates(store, [result]) };
    report(result, action, title, undo);
  }

  function failureToast(action, result) {
    let text = null;
    try {
      const t = resultText(action, result, '');
      if (t !== null && t.kind === 'error') text = t.text;
    } catch (err) {
      throwLater(err);
    }
    showToast(doc, { text: text ?? WORDS.failed, kind: 'error' });
  }

  /** Back to the draft after an attempt that kept the dialog open. */
  function endAttempt(question = null) {
    if (question !== null) question.setBusy(false);
    handle.setBusy(false);
    setSaving(false);
  }

  /** Run `save` for `request`; resolves `{ result }` or `{ error }`. */
  async function run(request) {
    try {
      return { result: await save(store, request) };
    } catch (error) {
      return { error };
    }
  }

  /** The edit's target: the id; its id and JSON when the id is shared; the JSON for an item with no id. */
  const targetOf = () => (source.id === null ? { json: source.json } : source.shared ? { id: source.id, json: source.json } : source.id);

  /** A save refused because the staged tile's file is gone: the pick is dropped (the draft is kept), so the next Save works. */
  function dropGoneIcon(result) {
    if (result.status !== 'refused' || result.reason !== 'file-gone' || staged.icon === null || staged.icon.file !== undefined) return;
    dropStagedIcon();
    renderIcon();
  }

  async function attemptSave() {
    if (mode === 'view' || inflight) return;
    // v1.4.4: a Save pressed while a tile call runs is busy at once, and reads the draft only when the call's result is in it
    const waited = tileCall !== null;
    if (waited) {
      setSaving(true);
      handle.setBusy(true);
      await tileCall;
      if (current === null || current.handle !== handle) return;
    }
    const now = readValues();
    // every error found is shown at once, each under its control; the focus goes to the first bad control (title, date, start)
    const bad = titleError(now);
    const eventBad = eventError(now, snapshot);
    const dateBad = eventBad !== null && eventBad.field === 'due' ? eventBad : null;
    // under the time row: an event's start, or a task's time with no date (only an event or only a task can fail it)
    const timeBad = eventBad !== null && eventBad.field === 'start' ? eventBad : taskTimeError(now, snapshot);
    clearErrors();
    if (bad !== null) showFieldError(errorP, titleInput, bad);
    if (dateBad !== null) showFieldError(dateErrorP, dateInput, dateBad.text);
    if (timeBad !== null) showFieldError(timeErrorP, startInput, timeBad.text);
    if (bad !== null || dateBad !== null || timeBad !== null) {
      if (waited) endAttempt();
      (bad !== null ? titleInput : dateBad !== null ? dateInput : startInput).focus();
      return;
    }
    const fields = fieldsNow(now);
    if (mode === 'edit' && Object.keys(fields).length === 0 && !stagedAnything()) {
      handle.close('unchanged');
      return;
    }
    setSaving(true);
    handle.setBusy(true);
    const files = stagedFiles();
    const request = mode === 'edit'
      ? { mode: 'edit', target: targetOf(), fields, removeIds: [...staged.removeIds], files }
      : { mode: 'new', from: null, fields, removeIds: [], files, place: insertPlace === null ? { top: true } : { before: [...insertPlace.before], after: [...insertPlace.after] } };
    const action = mode === 'edit' ? 'edit' : 'add';
    const sentDefault = fromDefault && files.icon !== null;
    let { result, error } = await run(request);
    // a default icon never blocks a new task (§4.4: a task without files saves when file storage fails): once more without it, with no word
    if (sentDefault && error === undefined && refusesIcon(result)) {
      dropStagedIcon();
      renderIcon();
      ({ result, error } = await run({ ...request, files: stagedFiles() }));
    }
    if (error !== undefined) {
      endAttempt();
      showToast(doc, { text: WORDS.failed, kind: 'error' });
      throwLater(error);
      return;
    }
    if (result.status === 'written') {
      handle.close('saved');
      reportWritten(result, action);
      return;
    }
    if (result.status === 'noop') {
      handle.close('unchanged');
      return;
    }
    endAttempt();
    dropGoneIcon(result);
    if (result.status === 'missing' && mode === 'edit') {
      askQuestion();
      return;
    }
    failureToast(action, result);
  }

  /** Save as new, one Save attempt like any other (the flag, `setBusy` on both dialogs). */
  async function saveAsNew(question) {
    if (inflight) return;
    setSaving(true);
    question.setBusy(true);
    handle.setBusy(true);
    const request = {
      mode: 'new', from: source.json, fields: fieldsNow(readValues()), removeIds: [...staged.removeIds], files: stagedFiles(), place: { top: true },
    };
    const { result, error } = await run(request);
    if (error !== undefined) {
      question.close('failed');
      endAttempt();
      showToast(doc, { text: WORDS.failed, kind: 'error' });
      throwLater(error);
      return;
    }
    if (result.status === 'written') {
      question.close('saved');
      handle.close('saved');
      reportWritten(result, 'add');
      return;
    }
    question.close('failed');
    endAttempt();
    dropGoneIcon(result);
    failureToast('add', result);
  }

  function askQuestion() {
    const question = dialogs.openDialog(doc, {
      title: W.questionTitle,
      content: W.questionText,
      className: 'mp-confirm',
      actions: [
        { label: W.saveAsNew, value: 'new', kind: 'primary', closes: false },
        { label: W.discard, value: 'discard', kind: 'danger' },
      ],
      initialFocus: 'new',
      onAction: (value, q) => saveAsNew(q),
    });
    question.result.then((value) => {
      if (value === 'discard') handle.close('discarded');
    });
    return question;
  }

  // ---------- Remind me ----------
  /** minutes -> the chip of a lead time that is not a preset: `span.rem-opt.on` holding the label and a `×` (an editable dialog only). */
  const chips = new Map();

  function newChip(m) {
    const label = leadLabel(m);
    const chip = el(doc, 'span', 'rem-opt on');
    chip.append(label);
    if (editable) {
      const x = button(doc, '×', 'ghost-btn small icon-btn');
      x.setAttribute('aria-label', W.removeLead(label));
      x.addEventListener('click', () => {
        if (inflight) return;
        const rest = [...chips.keys()].sort((a, b) => a - b);
        const next = rest[rest.indexOf(m) + 1];
        leads = removeLead(leads, m);
        syncLeads();
        clearRemNote();
        // the focus goes to the next ×, else the amount input
        (next === undefined ? amountInput : chips.get(next).x).focus();
      });
      chip.append(x);
      return { chip, x };
    }
    return { chip, x: null };
  }

  /**
   * Patch the box to `leads`: the presets' checkboxes, a chip inserted at its place or removed. Nothing is rebuilt (a focused control stays where it is). One linear pass
   * (FX11-5): `leads` is ascending (the view's cleaned list, `addLead`'s and `removeLead`'s results), so the chips are walked from the largest down, each new one inserted
   * before the chip that follows it, the first before the custom row; a stored list of thousands opens at once.
   */
  function syncLeads() {
    const want = new Set(leads);
    for (const [m, cb] of presetBoxes) cb.checked = want.has(m);
    for (const [m, entry] of chips) {
      if (!want.has(m)) {
        entry.chip.remove();
        chips.delete(m);
      }
    }
    let before = remCustom;
    for (let i = leads.length - 1; i >= 0; i -= 1) {
      const m = leads[i];
      if (LEAD_PRESETS.includes(m)) continue;
      let entry = chips.get(m);
      if (entry === undefined) {
        entry = newChip(m);
        remBox.insertBefore(entry.chip, before);
        chips.set(m, entry);
      }
      before = entry.chip;
    }
  }

  function clearRemNote() {
    remNote.textContent = '';
    amountInput.removeAttribute('aria-invalid');
    amountInput.removeAttribute('aria-describedby');
  }

  /** A refusal's sentence in `rem-note`; the amount input is `aria-invalid` and described by it for a refused amount only. */
  function refuse(text, onAmount) {
    remNote.textContent = text;
    if (onAmount) {
      amountInput.setAttribute('aria-invalid', 'true');
      amountInput.setAttribute('aria-describedby', remNoteId);
    }
  }

  const refusalText = { duplicate: (m) => W.leadDuplicate(leadLabel(m)), tooMany: () => W.leadTooMany };

  function addCustom() {
    if (inflight) return;
    clearRemNote();
    const got = leadOf(amountInput.value, unitSelect.value);
    if (got.error !== undefined) {
      refuse(got.error === 'far' ? W.leadFar : W.leadAmount, true);
      return;
    }
    const next = addLead(leads, got.minutes);
    if (next.error !== null) {
      refuse(refusalText[next.error](got.minutes), false);
      return;
    }
    leads = next.list;
    syncLeads();
  }

  syncLeads();

  function wireReminders() {
    for (const [m, cb] of presetBoxes) {
      cb.addEventListener('change', () => {
        if (inflight) {
          cb.checked = leads.includes(m);
          return;
        }
        clearRemNote();
        if (cb.checked) {
          const next = addLead(leads, m);
          if (next.error !== null) {
            // the screen never shows a lead time Save would not write
            cb.checked = false;
            refuse(refusalText[next.error](m), false);
            return;
          }
          leads = next.list;
        } else {
          leads = removeLead(leads, m);
        }
        syncLeads();
      });
    }
    addLeadBtn.addEventListener('click', addCustom);
    amountInput.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.ctrlKey === true || e.metaKey === true || composing(e) || e.repeat === true) return;
      if (dialogs.topDialog() !== handle.element) return;
      e.preventDefault(); // Enter adds the lead time and never saves
      addCustom();
    });
    amountInput.addEventListener('input', clearRemNote);
    unitSelect.addEventListener('change', clearRemNote);
  }

  // ---------- the dialog ----------
  const inner = dialogs.openDialog(doc, {
    title: titleFor(),
    className: 'mp-task',
    content,
    note: mode === 'view' ? '' : W.note,
    actions: mode === 'view'
      ? [{ label: W.close, value: 'close' }]
      : [{ label: W.cancel, value: 'cancel' }, { label: W.save, value: 'save', kind: 'primary', closes: false }],
    initialFocus: mode === 'view' ? 'title' : 'first',
    onAction: (value) => (value === 'save' ? attemptSave() : undefined),
  });
  // `close` forgets the dialog in the same synchronous step (the result settles at once, but a `.then` runs a microtask later): a call right after `handle.close(...)`
  // opens a new dialog instead of getting the closing one back.
  const forget = () => {
    if (current !== null && current.handle === handle) current = null;
  };
  handle = Object.freeze({
    element: inner.element, body: inner.body, result: inner.result, setBusy: inner.setBusy, close: (value) => { forget(); return inner.close(value); },
  });
  current = { mode, handle, saving: false };
  if (editable) buildTiles();
  applyKind();
  if (reasonP !== null) handle.element.setAttribute('aria-describedby', reasonP.id);
  if (typeof handle.element.querySelector === 'function') saveBtn = handle.element.querySelector('.primary-btn');
  // the rows follow the saved tiles, this page's writes and another tab's alike, until the dialog closes
  const unsubscribe = !editable ? null : store.on('change', (e) => {
    if (isObj(e) && e.what === KEYS.tiles) drawTiles();
  });

  handle.result.then(() => {
    if (unsubscribe !== null) unsubscribe();
    if (tileRows !== null) for (const { row } of Object.values(tileRows)) row.dispose();
    scope.close();
    forget();
  });

  if (editable) {
    // Enter in the title or the date saves; anywhere else Enter does what the browser does.
    const onEnter = (e) => {
      if (e.key !== 'Enter' || e.ctrlKey === true || e.metaKey === true || composing(e) || e.repeat === true) return;
      if (dialogs.topDialog() !== handle.element) return;
      e.preventDefault();
      attemptSave();
    };
    for (const input of [titleInput, locationInput, dateInput, startInput, endInput]) input.addEventListener('keydown', onEnter);
    // Ctrl+Enter or Cmd+Enter anywhere in the dialog saves.
    handle.element.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || (e.ctrlKey !== true && e.metaKey !== true) || composing(e) || e.repeat === true) return;
      if (dialogs.topDialog() !== handle.element) return;
      e.preventDefault();
      attemptSave();
    });
    // each error goes when its control is typed in; both time inputs clear the time error (either one fixes it)
    titleInput.addEventListener('input', () => {
      if (titleInput.getAttribute('aria-invalid') === 'true') clearError();
    });
    dateInput.addEventListener('input', () => {
      if (dateInput.getAttribute('aria-invalid') === 'true') clearDateError();
      if (!timeErrorP.hidden && timeErrorP.textContent === W.timeNeedsDate) clearTimeError(); // a date fixes a task's time with no date
    });
    for (const input of [startInput, endInput]) {
      input.addEventListener('input', () => {
        if (!timeErrorP.hidden) clearTimeError();
      });
    }
    for (const [btn, to] of [[taskKindBtn, 'task'], [eventKindBtn, 'event']]) {
      btn.addEventListener('click', () => {
        if (inflight || kind === to) return;
        kind = to;
        clearErrors(); // the errors belong to the kind that was pressed (the title's wording and the date's rule differ)
        applyKind();
      });
    }
    wireReminders();
    for (const type of ['input', 'change']) {
      colorInput.addEventListener(type, () => {
        colorTouched = true;
        showColorNote();
      });
    }

    uploadBtn.addEventListener('click', () => {
      if (inflight || filesRefusal()) return;
      iconInput.click();
    });
    iconInput.addEventListener('change', () => {
      const file = iconInput.files !== null && iconInput.files !== undefined ? iconInput.files[0] : undefined;
      iconInput.value = '';
      if (file === undefined || inflight) return;
      dropStagedIcon();
      const key = newFileId();
      stage(key, file);
      staged.icon = { key, file };
      staged.iconRemoved = false;
      renderIcon();
    });
    removeIconBtn.addEventListener('click', () => {
      if (inflight) return;
      const hadFocus = doc.activeElement === removeIconBtn;
      if (staged.icon !== null) dropStagedIcon(); // for a staged file or a picked tile this only drops it
      else staged.iconRemoved = !staged.iconRemoved;
      renderIcon();
      if (hadFocus && removeIconBtn.hidden) uploadBtn.focus();
    });
    addFilesBtn.addEventListener('click', () => {
      if (inflight || filesRefusal()) return;
      filesInput.click();
    });
    filesInput.addEventListener('change', () => {
      const picked = filesInput.files === null || filesInput.files === undefined ? [] : Array.from(filesInput.files);
      filesInput.value = '';
      if (inflight) return;
      for (const file of picked) {
        const key = newFileId();
        stage(key, file);
        const entry = { key, file, li: null };
        entry.li = stagedRow(entry);
        staged.files.push(entry);
        filesList.append(entry.li);
      }
      filesList.hidden = filesList.children.length === 0;
    });
  }
  return handle;
}
