// src/ui/dialog-task.js (v1.3.7, items 10 to 14; roadmap sections 4.4 and 7; F3's `#dlgTask`): the task dialog of the new app, in three modes: `new`, `edit` and
// `view` (read-only, for a task that can't be changed here). It builds the form, stages every file change in memory until Save (B9), saves through the one
// sequence of src/core/tasksave.js (`saveTask`) and says what happened as a toast with an Undo (actions.js' `report`).
//
//   const handle = openTaskDialog(document, { store, raster, report, view, reason, save, dialogs, cache });
//   taskDialogState()   frozen { open: 'new' | 'edit' | 'view' | null, saving }
//
// `view` is an item view for Edit and View (null for New); `reason` is `editReason(view, ...)`: a string opens the read-only view mode with that text, null
// opens Edit. `report(result, action, title, undo)` is actions.js'. `save` (default `saveTask`), `dialogs` (`{ openDialog, topDialog }`) and `cache` (default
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
// **A Save attempt** (Save, Enter in the title or date, Ctrl+Enter, or Save as new) sets one in-flight flag and `setBusy(true)` in the same synchronous step,
// so a second one does nothing (B10); the flag is cleared on every exit that keeps the dialog open. A written result closes the dialog and reports `Saved` or
// `Added` with an Undo; `missing` (the task was deleted elsewhere) asks Save as new or Discard; anything else is an error toast in the dialog with the draft kept.
//
// The sources of the rows are `cardModel(view).attachments`: a name (the model's default for a missing one), a file id only when the model gives one, and the
// raw reference only for its string `id` in `removeIds`. No data URL, no JSON of the item and no stored string ever reaches an attribute or an id.
//
// It must never: use an HTML sink, make a URL or read a file's bytes, open a tab, name a storage API, log, call `alert`, `confirm` or `prompt`, put a stored
// value in an id, a selector or an IDREF (ids come from a counter), or write anything itself (`saveTask` does).

import { createBlobCache } from '../core/blobs.js';
import { newFileId } from '../core/ids.js';
import { saveTask } from '../core/tasksave.js';
import { undoAdd, undoUpdates } from '../core/undo.js';
import { filePill, showFile } from './card.js';
import { openDialog, topDialog } from './dialogs.js';
import { WORDS, cardModel, resultText } from './list-model.js';
import { TASK_WORDS as W, changedFields, controlValues, sizeOf, titleError } from './task-model.js';
import { showToast } from './toasts.js';

const typeError = (what) => new TypeError(`openTaskDialog: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (err) => setTimeout(() => { throw err; }, 0);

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

const composing = (e) => e.isComposing === true || e.keyCode === 229;

export function openTaskDialog(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const {
    store, raster, report, view = null, reason = null, save = saveTask, dialogs = { openDialog: (d, o) => openDialog(d, o), topDialog }, cache = createBlobCache,
  } = options;
  if (!isObj(store) || ['tasks', 'state', 'fileStore'].some((n) => typeof store[n] !== 'function')) throw typeError('store must be a store');
  if (!isObj(raster)) throw typeError('raster must be a rasterizer');
  if (typeof report !== 'function') throw typeError('report must be a function');
  if (view !== null && !isObj(view)) throw typeError('view must be an item view or null');
  if (reason !== null && typeof reason !== 'string') throw typeError('reason must be a string or null');
  if (view === null && reason !== null) throw typeError('reason needs a view');
  if (typeof save !== 'function') throw typeError('save must be a function');
  if (!isObj(dialogs) || typeof dialogs.openDialog !== 'function' || typeof dialogs.topDialog !== 'function') throw typeError('dialogs must have openDialog and topDialog');
  if (typeof cache !== 'function') throw typeError('cache must be a function');
  if (current !== null) return current.handle;

  // ---------- what the dialog is about ----------
  const filesUp = () => store.state().files === 'available';
  const model = view === null ? null : cardModel(view, { today: NO_DAY, files: filesUp() });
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
  dateLabel.append(caption(doc, W.due), dateInput);

  const colorInput = el(doc, 'input');
  colorInput.type = 'color';
  colorInput.setAttribute('aria-label', W.taskColor);
  const colorField = el(doc, 'div', 'field');
  const colorRow = el(doc, 'div', 'row-inline');
  // An item without a color follows the theme, but a color input always shows a color: until the user picks one it says so.
  const colorNote = el(doc, 'span', 'task-color-note', W.themeColor);
  colorNote.id = `task-color-note-${n}`;
  colorRow.append(colorInput, colorNote);
  colorField.append(caption(doc, W.color), colorRow);

  const iconLabelId = `task-icon-label-${n}`;
  const iconField = el(doc, 'div', 'field span2');
  iconField.setAttribute('role', 'group');
  iconField.setAttribute('aria-labelledby', iconLabelId);
  const iconImg = el(doc, 'img', 'task-icon');
  iconImg.alt = '';
  const iconCaption = el(doc, 'span', 'task-icon-caption');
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

  grid.append(titleLabel, errorP, dateLabel, colorField, iconField, descLabel, filesField);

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
  const readValues = () => ({ title: titleInput.value, due: dateInput.value, description: descInput.value, color: colorInput.value });
  const snapshot = readValues();
  // `colorTouched`: the user picked a color (any pick, even the one shown). An item with no stored color gets it written then, whatever the value.
  const hasColor = view !== null && typeof view.color === 'string' && view.color !== '';
  let colorTouched = false;
  const showColorNote = () => {
    colorNote.hidden = hasColor || colorTouched;
    if (colorNote.hidden) colorInput.removeAttribute('aria-describedby');
    else colorInput.setAttribute('aria-describedby', colorNote.id);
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
    icon: null, // { key, file } or null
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

  function renderIcon() {
    const token = ++iconToken;
    const isCurrent = () => token === iconToken;
    let handle = null;
    let text = W.noIcon;
    if (staged.icon !== null) {
      text = staged.icon.file.name || WORDS.fileName;
      handle = handleOf(staged.icon.key);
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
  renderIcon();
  if (editable) filesRefusal();

  // ---------- saving ----------
  let handle;
  let saveBtn = null;

  const setSaving = (on) => {
    inflight = on;
    if (current !== null) current.saving = on;
    if (saveBtn !== null) saveBtn.textContent = on ? W.saving : W.save;
  };

  function showError(text) {
    errorP.textContent = text;
    errorP.hidden = false;
    titleInput.setAttribute('aria-describedby', errorP.id);
  }

  function clearError() {
    errorP.textContent = '';
    errorP.hidden = true;
    titleInput.removeAttribute('aria-invalid');
    titleInput.removeAttribute('aria-describedby');
  }

  /** The files of a request: the staged icon or its removal, and the staged attachments in order. */
  function stagedFiles() {
    return {
      icon: staged.icon !== null ? staged.icon.file : staged.iconRemoved ? 'remove' : null,
      attachments: staged.files.map((f) => f.file),
    };
  }

  const stagedAnything = () => staged.icon !== null || staged.iconRemoved || staged.files.length > 0 || staged.removeIds.size > 0;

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

  async function attemptSave() {
    if (mode === 'view' || inflight) return;
    const now = readValues();
    const bad = titleError(now);
    if (bad !== null) {
      showError(bad);
      titleInput.setAttribute('aria-invalid', 'true');
      titleInput.focus();
      return;
    }
    clearError();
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
      : { mode: 'new', from: null, fields, removeIds: [], files, place: { top: true } };
    const action = mode === 'edit' ? 'edit' : 'add';
    const { result, error } = await run(request);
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

  // ---------- the dialog ----------
  const inner = dialogs.openDialog(doc, {
    title: mode === 'new' ? W.newTitle : mode === 'edit' ? W.editTitle : W.viewTitle,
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
  if (reasonP !== null) handle.element.setAttribute('aria-describedby', reasonP.id);
  if (typeof handle.element.querySelector === 'function') saveBtn = handle.element.querySelector('.primary-btn');

  handle.result.then(() => {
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
    titleInput.addEventListener('keydown', onEnter);
    dateInput.addEventListener('keydown', onEnter);
    // Ctrl+Enter or Cmd+Enter anywhere in the dialog saves.
    handle.element.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || (e.ctrlKey !== true && e.metaKey !== true) || composing(e) || e.repeat === true) return;
      if (dialogs.topDialog() !== handle.element) return;
      e.preventDefault();
      attemptSave();
    });
    titleInput.addEventListener('input', () => {
      if (titleInput.getAttribute('aria-invalid') === 'true') clearError();
    });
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
      if (staged.icon !== null) records.delete(staged.icon.key);
      const key = newFileId();
      stage(key, file);
      staged.icon = { key, file };
      staged.iconRemoved = false;
      renderIcon();
    });
    removeIconBtn.addEventListener('click', () => {
      if (inflight) return;
      if (staged.icon !== null) {
        records.delete(staged.icon.key);
        staged.icon = null; // for a staged file this only drops it
      } else {
        staged.iconRemoved = !staged.iconRemoved;
      }
      renderIcon();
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
