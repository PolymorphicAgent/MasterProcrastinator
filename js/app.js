// ---------- Rendering ----------
// The sorts that reorder the active list (render() applies them; any other stored value shows the stored order).
const SORTS_ACTIVE = ['dueAsc', 'dueDesc', 'title'];

// Every render() takes a new generation. A file read of a card that resolves after the next render() belongs to a card that has
// left the document (render() is the only code that removes cards), so it draws nothing and makes no object URL (B30).
let renderGen = 0;

// The ids of the stored files that the cards of the current draw read (v1.1.4, item 24): renderItem adds an id when its card starts the
// read of that file, never when the read resolves. At its end render() revokes the list URLs of every other id (revokeUnusedListURLs).
let drawnFileIds = new Set();

// The picture of a file that has no picture of its own: a card's pill before and instead of a thumbnail, and the dialog's preview cards
const FILE_PLACEHOLDER_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none"><rect width="24" height="24" rx="4" fill="#6d28d9"/><path d="M7 8h10v8H7z" fill="white"/></svg>`);

function render() {
  renderGen++;

  const filter = els.searchInput.value.trim().toLowerCase();
  const sort = state.sort;
  const active = state.tasks.filter(t => !t.completed);
  const done = state.tasks.filter(t => t.completed);

  // a due that isn't a string sorts as '' (R10): localeCompare would throw on it, and no task would be drawn
  const dueText = t => (typeof t.due === 'string' ? t.due : '');
  if (sort === 'dueAsc') active.sort((a,b)=>dueText(a).localeCompare(dueText(b)));
  else if (sort === 'dueDesc') active.sort((a,b)=>dueText(b).localeCompare(dueText(a)));
  else if (sort === 'title') active.sort((a,b)=>sanitize(a.title).localeCompare(sanitize(b.title)));
  // manual: maintain stored order (implicit)

  const match = t => !filter || sanitize(t.title).toLowerCase().includes(filter);

  els.todoList.innerHTML = '';
  els.completedList.innerHTML = '';
  drawnFileIds = new Set();

  // The old cards are gone from here on, so whatever happens below the list URLs of the files that no drawn card reads are revoked
  // at the end (a throw before this line, in the sorts or the filter, leaves the old cards and their URLs as they are and sweeps nothing).
  try {
    active.filter(match).forEach(t => els.todoList.appendChild(renderItem(t)));
    done.filter(match).forEach(t => els.completedList.appendChild(renderItem(t, true)));

    // render() only reads: hw.tasks is written by the commit in js/store.js and by nothing else (not by render, focus,
    // visibility changes, unload or the 20-minute tick)
    updateProgress();
    updateInlineNotice(); // the inline notice follows the list (an adoption, a delete or a load that moved the items changes it)
    //TODO: toggle particles based on state.particles
  } finally {
    revokeUnusedListURLs(drawnFileIds);
  }
}

function renderItem(task, isCompleted=false) {
  const li = els.template.content.firstElementChild.cloneNode(true);
  try { li.dataset.id = task.id; } catch (err) { /* an id that can't be made a string (R10): the card is found by its task object, not by data-id */ }
  cardTasks.set(li, task); // handlers and the drop resolve this card to this task object, not to its data-id

  li.querySelector('.color-strip').style.background = textOr(task.color, 'var(--primary)'); // a color that isn't a string is the default (R10)
  const handle = li.querySelector('.drag-handle');
  // B22 (item 12): drag is off while the title filter is non-empty, and in the active list while the sort isn't manual. Both
  // the li (the template gives it draggable) and the handle then lose the attribute; the handlers below check as well.
  if (dragAllowed(isCompleted)) {
    li.setAttribute('draggable', 'true');
    handle.setAttribute('draggable', 'true');
  } else {
    li.removeAttribute('draggable');
    handle.removeAttribute('draggable');
  }

  const checkbox = li.querySelector('.check');
  checkbox.checked = !!task.completed;

  const gen = renderGen; // this card is current while no later render() has run
  const isCurrent = () => gen === renderGen;

  const iconEl = li.querySelector('.icon');
  if (task.iconId) {
    // src stays '' while the record is read and its kind decided; a missing record, or one with no Blob, keeps it (a dangling reference)
    iconEl.style.display = 'block';
    iconEl.src = '';
    if (typeof task.iconId === 'string') drawnFileIds.add(task.iconId); // this draw reads the file: its URL survives the sweep
    getFileRecord(task.iconId).then(async rec => {
      if (!isCurrent()) return;
      const blob = fileBlobOf(rec);
      if (!blob) return;
      const result = await iconSourceFor(task.iconId, blob, isCurrent, type => listObjectURL(task.iconId, blob, type));
      if (result === null) return;
      if (result.info) setStoredImage(iconEl, result.src, result.info, PLACEHOLDER_ICON, isCurrent); // a typed URL: its error shows the placeholder
      else iconEl.src = result.src;
      iconEl.alt = rec.name || '';
    }).catch(err => {
      iconEl.title = 'Unavailable'; // file storage is unavailable (or the file can't be read): the notice says why
      console.warn('icon load failed', err);
    });
  } else {
    iconEl.src = 'img/placeholder.png';
    iconEl.style.display = 'block';
  }

  li.querySelector('.title').textContent = textOr(task.title, '(Untitled)'); // R10: and a title that isn't a string
  const dueEl = li.querySelector('.due');
  // A `due` or a `description` that isn't a string (a hand edit, an odd import) shows as empty; nothing is written back (R5)
  dueEl.textContent = formatDue(typeof task.due === 'string' ? task.due : '');
  li.querySelector('.desc').innerHTML = renderDescription(task.description); // escaped first (js/untrusted.js); '' unless a string


  // Attachments
  const attDiv = li.querySelector('.attachments');
  attDiv.innerHTML = '';
  for (const a of (Array.isArray(task.attachments) ? task.attachments : [])) {
    if (!isObj(a)) continue; // a null or a number in an attachments array is kept in storage and not shown
    // A name that isn't a non-empty string shows as 'file' (R10): a legacy attachment that still holds inline data may have none (the
    // list is drawn before the move, which names it 'file'), and a stored or imported one may hold any type. Nothing is written back.
    const fileName = textOr(a.name, 'file');
    const pill = document.createElement('a');
    pill.className = 'attachment-pill';
    pill.download = fileName; // a plain click downloads under the file's name
    pill.title = fileName;
    pill.rel = 'noopener noreferrer';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = ensurePathLength(fileName, 35);

    // placeholder image for non-image types
    const img = document.createElement('img');
    img.src = FILE_PLACEHOLDER_SVG;

    const removeBtn = document.createElement('button');
    removeBtn.textContent = '✕';
    removeBtn.className = 'remove-attachment-btn';
    removeBtn.title = 'Remove this file';
    removeBtn.onclick = (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (alertIfFilesUnavailable()) return; // a file action: it says why instead of failing silently
        if (storeDialog('confirm', 'Remove this attachment?')) {
        removeAttachment(task, a.id); // the commit waits out the settle after the dialog (js/store.js)
        }
    };

    // open: with file storage down the pill has no link, so the click says why
    pill.addEventListener('click', (e) => {
      if (!pill.href && alertIfFilesUnavailable()) e.preventDefault();
    });

    pill.append(img, nameSpan);
    // an attachment with no id (unmoved inline data) has no ✕: v1.1.3 decides how such an item is edited (R10)
    if (typeof a.id === 'string' && a.id) pill.append(removeBtn);
    attDiv.appendChild(pill);

    // The href is an object URL of a typed copy (item 10): a safe kind opens in a tab, every other kind is octet-stream and downloads. A
    // safe image kind that isn't known to fail is also the thumbnail, from the same URL (its error shows the placeholder, item 25). A missing record, or one with no Blob, leaves the pill as it is.
    if (typeof a.id === 'string' && a.id) drawnFileIds.add(a.id); // this draw reads the file: its URL survives the sweep
    getFileRecord(a.id).then(async rec => {
      if (!isCurrent()) return;
      const blob = fileBlobOf(rec);
      if (!blob) return;
      const info = await fileInfo(a.id, blob);
      if (!isCurrent()) return;
      const url = listObjectURL(a.id, blob, pillBlobType(info.kind));
      pill.href = url;
      if (isSafeImageKind(info.kind) && info.decodes) setStoredImage(img, url, info, FILE_PLACEHOLDER_SVG, isCurrent);
    }).catch(err => {
      pill.title = fileName + ' (unavailable)';
      console.warn('attachment load failed:', err);
    });
  }

  if (isCompleted) li.classList.add('completed');

  // Actions
  li.querySelector('.edit-btn').addEventListener('click', () => openEditor(task));
  li.querySelector('.duplicate-btn').addEventListener('click', () => duplicateTask(task));
  li.querySelector('.delete-btn').addEventListener('click', () => deleteTask(task));
  checkbox.addEventListener('change', () => {toggleComplete(task, checkbox.checked); updateProgress();});

  // Drag events
  li.addEventListener('dragstart', e => {
    // a dispatched dragstart (the mobile project's test path) must not start a drag that is off either
    if (!dragAllowed(isCompleted)) { e.preventDefault(); return; }
    li.classList.add('dragging');
    e.dataTransfer.setData('text/plain', typeof task.id === 'string' ? task.id : ''); // an id that isn't a string throws in Firefox (B34); the drop finds the task by the card's object, not by this value
    e.dataTransfer.effectAllowed = 'move';
  });
  li.addEventListener('dragend', () => {
    li.classList.remove('dragging');
    storeFlush(); // an adopted list or a Put back question that waited for the drag (item 3)
    // A cancelled drag (Esc, a drop outside a list) puts the DOM back: dragover moved the card, storage didn't change. After
    // a drop the commit has drawn the list again, so this card is no longer in the page and nothing is drawn twice.
    if (li.isConnected) render();
  });

  return li;
}

setupDragAndDrop(els.todoList, false);     // Active list
setupDragAndDrop(els.completedList, true); // Completed list

/**
 * Is dragging a card allowed now (B22, item 12)? Not while the title filter is non-empty (the view shows only some of the tasks),
 * and not in the active list while it is sorted (the sorted order isn't the stored order); the completed list is never sorted.
 * `completedList` says which list the card is in, or is dropped on.
 */
function dragAllowed(completedList) {
  if (els.searchInput.value.trim() !== '') return false;
  if (!completedList && SORTS_ACTIVE.includes(state.sort)) return false;
  return true;
}

/** A filter or sort change during a drag cancels it: the dragged card loses its mark, so the events still to come move nothing. */
function cancelDrag() {
  const dragging = document.querySelectorAll('.todo-item.dragging');
  if (!dragging.length) return;
  dragging.forEach(el => el.classList.remove('dragging'));
  storeFlush(); // what waited for the drag (an adopted list, the Put back question) no longer has to
}

// ---------- CRUD ----------
// Every change to hw.tasks is a mutation through tasksCommit (js/store.js): it re-reads the stored list, applies a patch to
// the fresh list and writes it. A handler names its target by the task object its card was rendered from (or by id);
// the commit finds it again in the fresh list (by id, or by deep equality for a task without a string id).

/** The task a card handler or a caller means: the object itself, or the task with that id in this tab's list. */
function resolveTask(ref) {
  if (isObj(ref)) return ref;
  return state.tasks.find(t => t.id === ref) || null;
}

/** The commit's gate (the load has finished and the list is readable), for handlers that must not start a prompt or a file put otherwise. */
const taskCanMutate = () => state.loaded && !state.unreadable;

/**
 * The values Save would compute from the form, read back from the inputs: the color input lowercases hex and turns an
 * invalid color into #000000, the date input clears a non-ISO date, the text input strips line breaks and the textarea
 * turns CRLF into LF.
 */
function formValues() {
  return {
    title: els.titleInput.value.trim(),
    due: els.dueInput.value || '',
    description: els.descInput.value || '',
    color: els.colorInput.value || '#6d28d9',
  };
}

// What the dialog showed when it opened: the values Save would compute from the untouched form, the task's icon id and
// its attachment ids. Save patches only the fields whose value differs from it.
let dialogSnapshot = null;

// B9 (v1.1.4): the attachments that the dialog's cross removed and Save has not stored yet (file ids, memory only). openEditor and the dialog's
// close event clear it, so Cancel, the dialog's close button and Esc discard it; Save copies it before its first await.
let stagedRemovals = new Set();

const attachmentIdsOf = (task) => (Array.isArray(task?.attachments) ? task.attachments : []).filter(a => isObj(a) && a.id).map(a => a.id);

/** Unsaved input in the item dialog: a value Save would compute differs from the snapshot, or a file was chosen. */
function dialogHasUnsavedInput() {
  if (!dialogSnapshot) return false;
  if (stagedRemovals.size) return true; // a staged removal is unsaved input, as typed text is
  if (els.iconInput.files?.length || els.filesInput.files?.length) return true;
  const now = formValues();
  return Object.keys(now).some(k => now[k] !== dialogSnapshot.values[k]);
}

// Commits that the dialog itself started (Save, the dialog's attachment cross): they are this tab's own mutations, so the
// dialog's unsaved input doesn't hold back what they wait for (a Put back question, an adoption) — they would wait for the
// dialog to close, and the dialog closes only when they are done.
let dialogCommitsPending = 0;
function dialogCommit(spec) {
  dialogCommitsPending++;
  const done = spec.done;
  const result = tasksCommit({
    ...spec,
    done(result) {
      dialogCommitsPending--;
      if (done) done(result);
    },
  });
  // A Put back question that waited for the dialog no longer needs to: this commit is queued behind it
  storeFlush();
  return result;
}

// What the page tells js/store.js (item 3): nothing is adopted while the item dialog has unsaved input (from openEditor's
// snapshot until the dialog has closed, so the window between assigning the values and showModal() counts as open), and a
// card that is being dragged defers the draw of an adopted list and the Put back question.
storeUI.adoptBlocked = () => dialogSnapshot !== null && dialogCommitsPending === 0 && dialogHasUnsavedInput();
storeUI.dragging = () => !!document.querySelector('.todo-item.dragging');

// The Put back question (v1.1.2, R2) is #putBackDialog, a dialog of the page: a browser confirm() would be answered with `false` by
// Chrome at once, unseen, in a background tab. Its two buttons are the only answer (js/store.js, storePutBackAnswer). Esc doesn't
// answer: its cancel event is prevented, and a dialog that closes without an answer anyway opens again in a later task.
const putBackDialog = document.getElementById('putBackDialog');
storeUI.putBackOpen = (message) => {
  document.getElementById('putBackText').textContent = message;
  if (!putBackDialog.open) putBackDialog.showModal();
};
storeUI.putBackClose = () => {
  if (putBackDialog.open) putBackDialog.close();
};
document.getElementById('putBackPutBtn').addEventListener('click', () => storePutBackAnswer(true));
document.getElementById('putBackKeepBtn').addEventListener('click', () => storePutBackAnswer(false));
putBackDialog.addEventListener('cancel', (e) => e.preventDefault());
putBackDialog.addEventListener('close', () => {
  if (!storeQuestionOpen) return; // answered, or resolved by another tab: store.js has cleared it before closing the dialog
  setTimeout(() => {
    if (storeQuestionOpen && !putBackDialog.open) putBackDialog.showModal();
  }, 0);
});

// The dialog has closed (Save, Cancel, the cross, Esc): drop its snapshot and previews, then do what waited for it.
els.itemDialog.addEventListener('close', () => {
  dialogSnapshot = null;
  stagedRemovals = new Set(); // Cancel, the cross and Esc discard a staged removal (B9); Save has its own copy
  setSaving(false); // Cancel, the cross, Esc and a finished Save all end here
  previewGen++; // a preview that resolves now belongs to a dialog that has closed
  revokeDialogObjectURLs();
  storeFlush();
});

// B10, part 1 (v1.1.2): Save is disabled synchronously at the start of the submit handler, so one click makes one task. It is
// enabled again on every exit: the empty-title return, a failed save, Cancel, the cross, Esc (the dialog's close event) and the
// next openEditor.
function setSaving(on) {
  els.saveItemBtn.disabled = !!on;
}

/** A file read for the dialog: { rec } (null when there is no such record), or { unavailable: true } when file storage can't be read. */
async function dialogFileRecord(id) {
  try {
    return { rec: await getFileRecord(id) };
  } catch (err) {
    return { unavailable: true };
  }
}

// The dialog's preview of the task's current icon and attachments (the dialog's copy of the task). Its object URLs are the
// dialog's own (revoked here and when the dialog closes), so a render of the list never blanks an open dialog. With file
// storage down the dialog still opens and the previews say "unavailable". The dialog opens first and the previews fill in as
// they are ready (v1.1.3, item 10): each call takes a new generation, and closing the dialog takes one too, so a preview that
// resolves for an older generation or after the dialog closed draws nothing and makes no object URL.
//
// The cards themselves are built at once, before the first read (v1.1.3, R11): one per shown attachment and one for an icon, each
// with its final caption, FILE_PLACEHOLDER_SVG as its picture and the cross of an attachment with an id, so the dialog opens at the
// height it keeps (the previews used to add a row of cards after it was shown, and it grew and re-centred). A read only fills a
// card in: the picture of a file with a safe image kind (its <img>'s error swaps the placeholder in if it can't decode it), "(unavailable)"
// in its caption. A record that is missing leaves its card as built.
let previewGen = 0;

/** One preview card, added to the dialog: the placeholder picture and `caption`. */
function addPreviewCard(caption) {
  const card = document.createElement('div');
  card.className = 'preview-card';
  const img = document.createElement('img');
  img.src = FILE_PLACEHOLDER_SVG;
  const cap = document.createElement('div');
  cap.textContent = caption;
  card.append(img, cap);
  els.attachPreview.appendChild(card);
  return { card, img, cap };
}

/** The cross of an attachment's preview card (an attachment with an id only: the caller checks). */
function previewRemoveButton(a) {
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button'; // inside the form: without it the button submits, closes the dialog and saves
  removeBtn.textContent = '✕';
  removeBtn.className = 'remove-attachment-btn';
  removeBtn.title = 'Remove this file';
  removeBtn.onclick = (e) => {
    e.stopPropagation();
    if (alertIfFilesUnavailable()) return; // a file action, as on the card's pill: it says why instead of removing while storage is down
    if (!storeDialog('confirm', 'Remove this attachment?')) return;
    // B9 (v1.1.4): the removal is staged until Save and discarded by Cancel, the dialog's close button and Esc. Nothing is written
    // here: the preview is drawn again without the card, and Save removes the attachment from the fresh item. The typed fields
    // and the unsaved state stay as they are: the dialog isn't opened again.
    stagedRemovals.add(a.id);
    renderAttachmentPreview(editingTask).catch(err => console.warn('previews failed', err));
  };
  return removeBtn;
}

/**
 * Build the preview cards of `task` and start filling them in. The cards are in the page when this returns its promise, which is
 * before the first read can settle: openEditor calls it before showModal(), so the dialog is shown with its cards.
 */
async function renderAttachmentPreview(task) {
  const gen = ++previewGen;
  const isCurrent = () => gen === previewGen && els.itemDialog.open;
  revokeDialogObjectURLs();
  els.attachPreview.innerHTML = '';

  // The cards, in the order they have always had: the icon, then each attachment that is an object (R10: a name that isn't a string shows as 'file')
  const iconCard = task?.iconId ? addPreviewCard('Current icon') : null;
  const attachmentCards = [];
  for (const a of (Array.isArray(task?.attachments) ? task.attachments : [])) {
    if (!isObj(a)) continue;
    if (typeof a.id === 'string' && stagedRemovals.has(a.id)) continue; // staged for removal (B9): no card, so the pins count what Save will keep
    const name = ensurePathLength(textOr(a.name, 'file'), 24);
    const shown = addPreviewCard(name);
    if (typeof a.id === 'string' && a.id) shown.card.append(previewRemoveButton(a)); // no ✕ without an id, as on the card's pill (R10)
    attachmentCards.push({ a, name, ...shown });
  }

  // The fills, one file at a time (a decode that another card waits behind is the brief's decision)
  if (iconCard) {
    const { rec, unavailable } = await dialogFileRecord(task.iconId);
    if (!isCurrent()) return;
    if (unavailable) iconCard.cap.textContent = 'Current icon (unavailable)';
    const blob = fileBlobOf(rec);
    if (blob) {
      let result;
      try {
        result = await iconSourceFor(task.iconId, blob, isCurrent, type => typedObjectURL(blob, type, _dialogObjectURLs));
      } catch (err) {
        console.warn('icon preview failed', err);
        result = { src: PLACEHOLDER_ICON, info: null };
      }
      if (result === null) return;
      if (result.info) setStoredImage(iconCard.img, result.src, result.info, PLACEHOLDER_ICON, isCurrent);
      else iconCard.img.src = result.src;
    }
  }

  for (const { a, name, img, cap } of attachmentCards) {
    const { rec, unavailable } = await dialogFileRecord(a.id);
    if (!isCurrent()) return;
    if (unavailable) cap.textContent = name + ' (unavailable)';
    const blob = fileBlobOf(rec);
    if (blob) {
      // a safe image kind that isn't known to fail is shown from a typed copy (its error shows the placeholder); every other file keeps the file placeholder
      try {
        const info = await fileInfo(a.id, blob);
        if (!isCurrent()) return;
        if (isSafeImageKind(info.kind) && info.decodes) setStoredImage(img, typedObjectURL(blob, info.kind, _dialogObjectURLs), info, FILE_PLACEHOLDER_SVG, isCurrent);
      } catch (err) {
        console.warn('attachment preview failed', err);
      }
    }
  }
}

async function openEditor(ref=null) {
  if (!taskCanMutate()) return; // the commit refuses too; this is before any file read
  setSaving(false);
  const task = ref == null ? null : resolveTask(ref);
  if (ref != null && !task) return;
  // B24 (item 7): an item that holds inline data is read-only: the alert says why and no dialog opens (the commit checks again on the
  // fresh item: this tab's copy may be stale)
  if (task && holdsInlineData(task)) { storeDialog('alert', inlineReadOnlyMessage()); return; }
  // the dialog's copy of the task as read: it finds the task again in the fresh list, and it is what "save as a new task" copies
  editingTask = task ? JSON.parse(JSON.stringify(task)) : null;
  els.dialogTitle.textContent = task ? 'Edit Task' : 'New Task';

  // A field that isn't a string fills its control with '' (the color with the default), and so does not make the dialog throw or
  // change on Save (R10): the snapshot below is taken from what the controls hold, and Save patches only what differs from it.
  els.titleInput.value = textOr(task?.title, '');
  els.dueInput.value = textOr(task?.due, '');
  els.descInput.value = textOr(task?.description, '');
  els.colorInput.value = textOr(task?.color, '#6d28d9');
  els.iconInput.value = '';
  els.filesInput.value = '';
  stagedRemovals = new Set();
  // the snapshot, before the first await: what the controls hold after the assignments above
  dialogSnapshot = { values: formValues(), iconId: task?.iconId || null, attachmentIds: attachmentIdsOf(task) };

  // The preview cards are built before the dialog is shown (R11), so it opens at its final height; the call returns at its first read,
  // and no read settles before showModal() below has run. The pictures fill in as they are ready; a failure leaves the dialog as it is.
  const previews = renderAttachmentPreview(task);
  els.itemDialog.showModal();
  els.titleInput.focus();
  previews.catch(err => console.warn('previews failed', err));
}

/** Delete file records that this save wrote and that nothing references. */
function discardNewFiles(ids) {
  cleanUpFiles(ids); // each delete is started at once and independently; never aborted, never awaited
}

const SAVE_AS_NEW_QUESTION = 'This task was deleted in another tab. Save your changes as a new task?';

// Update
els.itemForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.itemDialog.returnValue === 'cancel') {
    itemDialog.close();
    return;
  }
  // B10, part 2 (v1.1.2, R13): a submit that arrives while Save is disabled (a dispatched event, requestSubmit()) is a second one
  // for a save that has started: it does nothing
  if (els.saveItemBtn.disabled) return;
  setSaving(true); // synchronously, before anything can await: a second click on the disabled button does nothing (B10)
  if (!taskCanMutate()) {
    setSaving(false);
    // the tab became unreadable while the dialog was open (R12): the dialog stays open with its input, and says why nothing was saved
    if (state.unreadable) storeDialog('alert', "Your saved tasks couldn't be read, so this change wasn't saved. Use Export raw data instead.");
    return;
  } // before any file put
  const values = formValues();
  if (!values.title) { setSaving(false); return; }
  // captured before any await: Cancel and a second click can change them
  const task = editingTask;
  const snap = dialogSnapshot;
  const staged = new Set(stagedRemovals); // B9: Save's own copy, before the first await: a Cancel during the file puts clears the dialog's set, not this one
  const iconFile = els.iconInput.files && els.iconInput.files[0] ? els.iconInput.files[0] : null;
  const chosen = els.filesInput.files ? [...els.filesInput.files] : [];

  // With file storage down a chosen file can't be stored: say why and save nothing (the dialog stays open)
  if ((iconFile || chosen.length) && alertIfFilesUnavailable()) { setSaving(false); return; }

  const newFileIds = [];
  let newIconId = null;
  const newAtt = [];
  try {
    // Every id is chosen, and recorded in newFileIds, before its put starts: a put that fails or expires may still have written, and
    // the clean-up below deletes it too (v1.1.3, §4.4). Each put has its deadline (5 s, and 1 s more for each started 10 MB).
    // icon
    if (iconFile) {
      const id = generateFileId();
      newFileIds.push(id);
      await putFileBlob(iconFile, iconFile.name, iconFile.type, id, filePutDeadlineMs(iconFile.size));
      newIconId = id;
    }
    // attachments
    for (const f of chosen) {
      const id = generateFileId();
      newFileIds.push(id);
      await putFileBlob(f, f.name, f.type, id, filePutDeadlineMs(f.size));
      newAtt.push({ id, name: f.name, type: f.type });
    }
  } catch (err) {
    discardNewFiles(newFileIds); // nothing ever referenced them
    setSaving(false);
    storeDialog('alert', "Couldn't store the chosen file, so nothing was saved. Your tasks are safe.");
    return;
  }

  // A chosen icon replaces an inline one: iconDataURL, iconName and iconType leave in the patch that sets iconId (§4.4 allows it
  // once iconId is set), so no later load's move can put the old inline icon back over the chosen one (R8)
  const inlineIconKeys = newIconId ? ['iconDataURL', 'iconName', 'iconType'] : undefined;

  // The fields the user changed (the icon only when a file was chosen), and the fresh task's attachments without the staged removals
  // (only entries with an id, B9) plus the new ones. `removed` collects the ids that the filter took out: an id another tab already
  // removed is not there, so it stamps nothing, writes nothing and queues nothing. `attachments` is in the patch only when the filter
  // removed something or a file was chosen; the new files are appended to the fresh task's attachments, which include any that another
  // tab added.
  const changedFields = (cur, removed) => {
    const patch = {};
    for (const k of ['title', 'due', 'description', 'color']) if (values[k] !== snap.values[k]) patch[k] = values[k];
    if (newIconId) patch.iconId = newIconId;
    const curAtt = Array.isArray(cur.attachments) ? cur.attachments : [];
    const kept = staged.size ? curAtt.filter(a => !(isObj(a) && typeof a.id === 'string' && staged.has(a.id))) : curAtt;
    if (kept.length !== curAtt.length) {
      for (const a of curAtt) if (isObj(a) && typeof a.id === 'string' && staged.has(a.id) && !removed.includes(a.id)) removed.push(a.id);
    }
    if (newAtt.length || kept.length !== curAtt.length) patch.attachments = [...kept, ...newAtt];
    return patch;
  };

  // asNew: the task was deleted in another tab and the user chose to save the edit as a new task (item 4)
  const commitSave = (asNew) => dialogCommit({
    name: asNew ? 'saveAsNew' : (task ? 'edit' : 'create'),
    apply(list, ctx) {
      if (!task) {
        // item 8: a task made in the New Task dialog gets updatedAt equal to its createdAt, and completedAt: null
        const now = Date.now();
        list.unshift(normalizeTaskItem({
          id: uid(),
          title: values.title, due: values.due, description: values.description, color: values.color,
          iconId: newIconId || null,
          attachments: newAtt,
          completed: false,
          createdAt: now,
          updatedAt: now,
          completedAt: null,
        }));
        return list;
      }
      const i = findTaskIndex(list, task);
      if (i < 0) {
        if (!asNew) { ctx.missing = true; return null; } // nothing is written; the done callback asks
        // A new task built from the copy this dialog read: every field (kind and unknown ones included), the user's changed
        // fields and appended files applied, a fresh id, createdAt = updatedAt = now, completed as it was and completedAt
        // now if completed, else null. File references in the copy are kept, even if their records are gone.
        const now = Date.now();
        // (the staged removals are not in the copy; the old task's files are queued by the tab that deleted it, so nothing is freed)
        list.unshift(patchTaskItem(task, {
          ...changedFields(task, []),
          id: uid(), createdAt: now, updatedAt: now, completedAt: task.completed ? now : null,
        }, { remove: inlineIconKeys }));
        return list;
      }
      // patch only what the user changed; an untouched field stays as stored (if another tab put the original back, the
      // edit's patch applies to it)
      const cur = list[i];
      // B24 (item 7): the fresh item holds inline data (this tab's copy was stale): nothing is written, the commit says why
      if (holdsInlineData(cur)) { ctx.inline = true; return null; }
      const removed = [];
      const patch = changedFields(cur, removed);
      if (!Object.keys(patch).length) return null; // a Save that changes nothing writes nothing
      // the files that stop being used (queued in done, §4.8): the fresh item's old icon, and the attachments the filter removed
      if (newIconId || removed.length) ctx.freed = [...(newIconId ? [cur.iconId] : []), ...removed];
      list[i] = patchTaskItem(cur, patch, { stamp: true, remove: inlineIconKeys }); // an edit that changes something is a content change (item 8)
      return list;
    },
    done(result) {
      if (result.ctx.missing) {
        // The task is gone from the stored list. A prompt ends the step: OK starts a new commit from the top (fresh read), so a
        // write from another tab that landed while the question was open survives, and so does the new task. The new commit
        // waits out the settle after the dialog (js/store.js), so that read sees the writes that landed while it was open.
        if (storeDialog('confirm', SAVE_AS_NEW_QUESTION)) {
          commitSave(true);
        } else {
          // Cancel: the records this save wrote are deleted (nothing references them), and the dialog stays open with its
          // input and Save enabled again: Save asks again, or the user closes the dialog (a tab switch can answer a confirm
          // with false in Chrome, and that must not throw the typed edit away).
          discardNewFiles(newFileIds);
          setSaving(false);
        }
        return;
      }
      if (result.ctx.inline) {
        // The read-only gate refused this Save: the records it wrote are deleted (nothing references them), the alert says why, and the
        // dialog stays open with its input and Save enabled again, as when the save-as-new question is cancelled.
        discardNewFiles(newFileIds);
        setSaving(false);
        storeDialog('alert', inlineReadOnlyMessage());
        render();
        return;
      }
      if (result.dropped) {
        // Put back's own write failed while this Save waited behind the question (v1.1.3, R3): this commit never ran, Put back has
        // shown the storage-full alert, and the list it restored doesn't reference what this save wrote. The records are deleted,
        // and the dialog stays open with its input and Save enabled again, as after the save-as-new Cancel.
        discardNewFiles(newFileIds);
        setSaving(false);
        return;
      }
      if (result.status === 'written') queueFreedFiles(result.ctx.freed || [], result.list); // a replaced icon: queued, never deleted at once
      if (result.status === 'failed') {
        // This save's own hw.tasks write failed (R18): the change stays on screen and in memory (B20), so nothing is deleted at once,
        // but the next mutation or a reload drops it and nothing would reference these records. They are queued like every release:
        // the processor deletes them after 24 h only if no stored list references them by then. The replaced icon is not queued:
        // the stored list still uses it.
        queueFileDeletes(newFileIds);
      }
      if (result.status === 'written' || result.status === 'noop' || result.status === 'failed') {
        els.itemDialog.close();
      } else {
        discardNewFiles(newFileIds); // refused: nothing references them
        setSaving(false);
      }
    },
  });
  commitSave(false);
});

// Remove one attachment from a task (the card's pill): a by-id patch on the fresh task. Its file is queued in mp.pendingDeletes once the
// list is stored (v1.1.3, §4.8), unless a task of the stored list still references it. The Edit dialog's cross doesn't come here any more:
// it stages the removal until Save (B9, v1.1.4).
function removeAttachment(taskRef, fileId) {
  if (typeof fileId !== 'string' || !fileId) return; // an attachment with no id (unmoved inline data) is never matched by "no id" (R10)
  const target = resolveTask(taskRef);
  if (!target) return;
  return tasksCommit({
    name: 'removeAttachment',
    apply(list, ctx) {
      const i = findTaskIndex(list, target);
      if (i < 0) { ctx.missing = true; return null; }
      const cur = list[i];
      if (holdsInlineData(cur)) { ctx.inline = true; return null; } // B24 (item 7): the item is read-only until its inline data has moved
      if (!Array.isArray(cur.attachments)) return null;
      const next = cur.attachments.filter(a => !(isObj(a) && a.id === fileId));
      if (next.length === cur.attachments.length) return null;
      list[i] = patchTaskItem(cur, { attachments: next }, { stamp: true }); // an attachment removal is a content change (item 8)
      return list;
    },
    done(result) {
      if (result.status === 'written') queueFreedFiles([fileId], result.list);
      if (result.ctx.inline) { storeDialog('alert', inlineReadOnlyMessage()); render(); }
    },
  });
}

/** The file ids that a task holds: its icon and its attachments. */
const filesOfTask = (t) => [t.iconId, ...(Array.isArray(t.attachments) ? t.attachments : []).map(a => isObj(a) ? a.id : null)].filter(id => typeof id === 'string' && id);

// An item that holds inline data is deleted only after its own confirmation (B24, §4.4): its files were never moved into storage and go
// with it, for good. The plain question comes first for an item that doesn't hold any in this tab's copy; if the fresh item does,
// the commit refuses (ctx.inline) and done asks again with this text.
const INLINE_DELETE_QUESTION = "This task still holds files that couldn't be moved into storage. Deleting it deletes them too, for good. Export first to keep a copy. Delete anyway?";

function deleteTask(ref, prompt=true) {
  const task = resolveTask(ref);
  if (!task || !taskCanMutate()) return;
  // a prompt ends the step: the mutation starts from the top (re-read, checks, patch, write) after it, and the commit waits
  // 250 ms after the dialog (the settle, js/store.js) before it reads. Which question was shown is recorded in the spec.
  let confirmed = 'none';
  if (prompt) {
    if (holdsInlineData(task)) {
      if (!storeDialog('confirm', INLINE_DELETE_QUESTION)) return;
      confirmed = 'inline';
    } else {
      if (!storeDialog('confirm', 'Delete this task?')) return;
      confirmed = 'plain';
    }
  }
  commitDelete(task, confirmed);
}

function commitDelete(task, confirmed) {
  tasksCommit({
    name: 'delete',
    confirmed,
    apply(list, ctx) {
      const i = findTaskIndex(list, task);
      if (i < 0) { ctx.missing = true; return null; } // already deleted elsewhere
      // after the inline confirmation the delete commits whatever the fresh item holds (the user decided); after any other, an item that
      // holds inline data now (another tab, or an adoption, changed it) is not deleted without that question
      if (confirmed !== 'inline' && holdsInlineData(list[i])) { ctx.inline = true; return null; }
      ctx.removed = list.splice(i, 1)[0];
      return list;
    },
    done(result) {
      if (result.ctx.inline) {
        if (storeDialog('confirm', INLINE_DELETE_QUESTION)) commitDelete(task, 'inline'); // a new commit from the top, after the settle
        else render();
        return;
      }
      // queue the removed task's files that no task of the stored list still uses (never when the write failed; §4.8)
      if (result.status === 'written' && result.ctx.removed) queueFreedFiles(filesOfTask(result.ctx.removed), result.list);
      if (result.status !== 'written') render();
    },
  });
}

function duplicateTask(ref) {
  const task = resolveTask(ref);
  if (!task) return;
  tasksCommit({
    name: 'duplicate',
    apply(list, ctx) {
      const i = findTaskIndex(list, task);
      if (i < 0) { ctx.missing = true; return null; }
      if (holdsInlineData(list[i])) { ctx.inline = true; return null; } // B24 (item 7)
      const copy = JSON.parse(JSON.stringify(list[i]));
      // B13 and item 8: a duplicate keeps " (copy)" and completed: false, gets a fresh id, createdAt = updatedAt = now and
      // completedAt: null. Every other field is copied as it is (classic doesn't interpret v2's fields).
      const now = Date.now();
      copy.id = uid();
      copy.title = typeof copy.title === 'string' ? copy.title + ' (copy)' : '(copy)'; // a title that can't become a string would throw here (B34)
      copy.completed = false;
      copy.createdAt = now;
      copy.updatedAt = now;
      copy.completedAt = null;
      list.splice(i + 1, 0, normalizeTaskItem(copy));
      return list;
    },
    done(result) { if (result.ctx.inline) { storeDialog('alert', inlineReadOnlyMessage()); render(); } },
  });
}

function toggleComplete(ref, isDone) {
  const task = resolveTask(ref);
  if (!task) return;
  tasksCommit({
    name: 'toggleComplete',
    apply(list, ctx) {
      const i = findTaskIndex(list, task);
      if (i < 0) { ctx.missing = true; return null; }
      // completing or un-completing is a content change (item 8): updatedAt, and completedAt = now or null. A toggle that
      // finds the task already in that state (another tab did it) changes nothing and stamps nothing.
      if (!!list[i].completed === !!isDone) return null;
      if (holdsInlineData(list[i])) { ctx.inline = true; return null; } // B24 (item 7)
      const now = Date.now();
      list[i] = patchTaskItem(list[i], { completed: !!isDone, completedAt: isDone ? now : null }, { stamp: now });
      return list;
    },
    // a refused or no-op toggle puts the checkbox back
    done(result) {
      if (result.ctx.inline) storeDialog('alert', inlineReadOnlyMessage());
      if (result.status !== 'written') render();
    },
  });
}

// ---------- Sorting & Filtering ----------
els.searchInput.addEventListener('input', () => {
  cancelDrag();
  render();
});
els.sortSelect.addEventListener('change', (e) => {
  cancelDrag();
  const changed = e.target.value !== state.sort; // a key is written only when it changes (item 11)
  if (changed && !writeSetting('hw.sort', e.target.value)) {
    // the write failed (v1.1.4, item 10): the menu shows the sort it showed before, and the state and the list stay as they were
    e.target.value = [...e.target.options].some((o) => o.value === state.sort) ? state.sort : 'manual';
    return;
  }
  state.sort = e.target.value;
  render();
});

// ---------- Completed utilities ----------
els.clearCompletedBtn.addEventListener('click', () => {
  if (!taskCanMutate()) return;
  if (!storeDialog('confirm', 'Clear all completed tasks?')) return;
  // the tasks that are completed in this tab's list (the filter is ignored), taken after the prompt; one that another tab
  // completed meanwhile is not among them, and one that another tab un-completed stays
  const doomed = state.tasks.filter(t => t.completed);
  const ids = new Set(doomed.filter(t => typeof t.id === 'string').map(t => t.id));
  const texts = new Set(doomed.filter(t => typeof t.id !== 'string').map(t => JSON.stringify(t)));
  tasksCommit({
    name: 'clearCompleted',
    apply(list, ctx) {
      ctx.removed = [];
      ctx.keptInline = 0;
      const next = list.filter(e => {
        // frozen (§4.6, §4.12): only an object with completed === true, in the set taken after the confirm, whose kind is absent or
        // 'task' (an 'event', and any kind a later version adds, stays and is never counted), and that holds no inline data
        const doomedNow = isObj(e) && e.completed === true && (e.kind === undefined || e.kind === 'task') &&
          (typeof e.id === 'string' ? ids.has(e.id) : texts.has(JSON.stringify(e)));
        if (!doomedNow) return true;
        if (holdsInlineData(e)) { ctx.keptInline++; return true; } // B24: skipped and counted, never stripped
        ctx.removed.push(e);
        return false;
      });
      return next.length === list.length ? null : next;
    },
    // the removed items' files are queued (§4.8, B8), unless a task of the written list still references them; then, for a write
    // and for a no-op, the alert says how many completed items were kept because they hold inline data
    done(result) {
      if (result.status === 'written') queueFreedFiles(result.ctx.removed.flatMap(filesOfTask), result.list);
      if ((result.status === 'written' || result.status === 'noop') && result.ctx.keptInline) {
        const n = result.ctx.keptInline;
        storeDialog('alert', n === 1
          ? "1 completed task still holds files that couldn't be moved into storage, so it was kept. Export first to keep a copy, then delete it on its own."
          : n + " completed tasks still hold files that couldn't be moved into storage, so they were kept. Export first to keep a copy, then delete them one by one.");
      }
    },
  });
});

// ---------- Export/Import ----------
// Export (B24 and the owner's Q1, v1.1.3, item 8). One function serves the header's button and the inline notice's Export button.
//   - An item's inline icon and inline attachments (a dataURL and no id) are written exactly as stored, in their place.
//   - A stored icon and stored attachments are read from IndexedDB, as before; a record that isn't there (a read that resolves with
//     nothing) is left out, with no marker.
//   - While file storage is down, or when reading a record fails (the open fails or times out, a read rejects or passes its deadline,
//     or a record's blob can't be read), Export asks once: "... Export your tasks without them?" Cancel exports nothing. OK writes
//     v2's markers (§4.13) for every stored reference: iconOmitted: true (and no iconId, iconDataURL, iconName or iconType) and
//     {name, type, omitted: true} for each stored attachment, with the inline data in full.
//   - A stored iconOmitted is deleted from the copy of every item unless this export writes its own marker for the item.
//   - No rejection leaves the click handler.
const EXPORT_WITHOUT_FILES_QUESTION = "File storage isn't available, so the icons and attachments kept there can't be included. Export your tasks without them?";

/** A failure to read a stored file while exporting (a record read, or a record's blob): the export then asks its question. */
function exportFilesDownError(cause) {
  const e = new Error('file storage could not be read for the export');
  e.name = 'ExportFilesDown';
  e.cause = cause;
  return e;
}

/** A stored file record with a blob for the export, or null when there is none; a failed read throws ExportFilesDown. Only a file id is read
 *  (B34): any other id, an object above all (the record read throws on it, and that was taken for file storage being down), is left out as a
 *  missing record is, with no question. */
async function exportRecord(id) {
  if (!isFileId(id)) return null;
  let rec;
  try {
    rec = await getFileRecord(id);
  } catch (err) {
    throw exportFilesDownError(err);
  }
  return fileBlobOf(rec) ? rec : null;
}

/**
 * The data URL of a stored file's blob, or null when its bytes can't be read (B35): a rejection of the encode whose name is neither
 * TimeoutError nor AbortError, which is the reader's own `error` (NotReadableError, NotFoundError and the like). The file is then left out
 * with v2's marker and the export goes on. A deadline that passed (TimeoutError) or an abort still means that file storage is down:
 * it throws ExportFilesDown and Export asks its files question.
 */
async function exportDataURL(blob) {
  try {
    return await blobToDataURL(blob);
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw exportFilesDownError(err);
    return null;
  }
}

/** An icon that the export leaves out: v2's marker (§4.13), and no reference or inline field of it. */
function omitIcon(tcopy) {
  for (const k of ['iconId', 'iconDataURL', 'iconName', 'iconType']) delete tcopy[k]; // an item with an iconId holds no inline icon (R8)
  tcopy.iconOmitted = true;
}

/**
 * The tasks as the export file holds them. `down`: write the markers for every stored reference instead of reading the files.
 * `run` is the carrier of one run (v1.1.4): `run.unreadable` collects the names of the files whose bytes couldn't be read and that were
 * left out with a marker (B35); without it nothing is collected. `run.hold` (item 26, I3) is the export's hold (newExportHold in
 * js/store.js): each stored file's data URL is handed to it right after its encode and the copy holds its sentinel, so the export's text
 * is cut at the sentinels and every data URL is its own Blob. With no `run.hold` the copies hold the data URL strings, as before: the
 * oracle of the tests is buildExportTasks(state.tasks, false).
 */
async function buildExportTasks(tasks, down, run) {
  const out = [];
  for (const t of tasks) {
    const tcopy = { ...t };
    delete tcopy.iconOmitted; // a stored marker is never copied (classic 1.0's import leaves it in hw.tasks); a marker of this export is set below
    // icon: the inline fields (iconDataURL, iconName, iconType) pass through as they are
    if (typeof t.iconId === 'string' && t.iconId) {
      if (down) {
        omitIcon(tcopy);
      } else {
        const rec = await exportRecord(t.iconId);
        if (rec) {
          const url = await exportDataURL(rec.blob);
          if (url === null) {
            omitIcon(tcopy);
            if (run) run.unreadable.push(textOr(rec.name, textOr(t.iconName, 'file')));
          } else {
            tcopy.iconDataURL = run && run.hold ? run.hold.hold(url) : url;
            tcopy.iconName = rec.name;
            tcopy.iconType = rec.type;
          }
        }
      }
    }
    // attachments
    const outAtt = [];
    for (const a of (Array.isArray(t.attachments) ? t.attachments : [])) { // an entry that isn't an object is kept in storage and left out (R9)
      if (!isObj(a)) continue;
      if (a.dataURL && !a.id) { outAtt.push(a); continue; } // unmoved inline data: exactly as stored, every field kept (B24, §4.4)
      if (!a.id) continue;
      if (down) { outAtt.push({ name: a.name, type: a.type, omitted: true }); continue; }
      const rec = await exportRecord(a.id);
      if (rec) {
        const url = await exportDataURL(rec.blob);
        if (url === null) {
          outAtt.push({ name: a.name, type: a.type, omitted: true }); // B35: the bytes can't be read: this file only, as the files question writes it
          if (run) run.unreadable.push(textOr(rec.name, textOr(a.name, 'file')));
        } else {
          outAtt.push({ name: rec.name, type: rec.type, dataURL: run && run.hold ? run.hold.hold(url) : url });
        }
      }
    }
    tcopy.attachments = outAtt;
    out.push(tcopy);
  }
  return out;
}

async function exportTasksFile() {
  // A tab that loaded unreadable data holds no list at all: a file with no tasks would look like a backup (R11). A tab that became
  // unreadable while open still has the list it shows, and exports it.
  if (state.unreadable && !storeLastSealed) {
    storeDialog('alert', "Your saved tasks couldn't be read, so there is nothing to export here. Use Export raw data instead.");
    return;
  }
  const tasks = state.tasks;
  // Is file storage down while the list references stored files? (state.filesUnavailable is set by a failed or timed-out open)
  let down = false;
  if (tasks.some(t => filesOfTask(t).length)) {
    if (state.filesUnavailable) down = true;
    else {
      try {
        await openDB();
      } catch (err) {
        down = true;
      }
    }
  }
  if (down && !storeDialog('confirm', EXPORT_WITHOUT_FILES_QUESTION)) return;
  let exportTasks;
  let run = { unreadable: [], hold: newExportHold() }; // fresh for each build attempt (the retry's has no reads), so a retry holds no part of the first
  try {
    exportTasks = await buildExportTasks(tasks, down, run);
  } catch (err) {
    if (down || !err || err.name !== 'ExportFilesDown') throw err;
    // a record read failed or passed its deadline, or an encode did: Export stops reading records and asks the same question once
    console.warn('export: file storage could not be read', err.cause);
    if (!storeDialog('confirm', EXPORT_WITHOUT_FILES_QUESTION)) return;
    run = { unreadable: [], hold: newExportHold() };
    exportTasks = await buildExportTasks(tasks, true, run);
  }
  // the file's Blob is made from parts (item 26): the text between the stored files' data URLs, and one Blob per data URL, in order; the bytes
  // are those of one JSON.stringify(..., null, 2) of the same tree
  const blob = new Blob(run.hold.parts({ version: 1, exportedAt: new Date().toISOString(), tasks: exportTasks }), { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'todo-list.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 3000);
  // B35: after the download, one alert names the files that were left out because their bytes couldn't be read (before the flag clears)
  if (run.unreadable.length) storeDialog('alert', "These files couldn't be read, so the export leaves them out: " + run.unreadable.join(', ') + '.');
}

// O3/B16 (v1.1.4): Export is single-flight. The flag is set before the first await and cleared in the same `finally` that puts the button's
// text back, so every exit ends the run: Cancel at the files question, the unreadable alert, a failure, an expired encode and the
// download. A call while a run goes returns at once, from the header's button and from the notice's. The notice's button is not
// relabelled (its row is setNotice's, which rewrites a row only when its text or label changes).
let exporting = false;

/** Export (the header's button and the inline notice's button): never rejects. */
async function runExport() {
  if (exporting) return;
  exporting = true;
  const label = els.exportBtn.textContent;
  els.exportBtn.disabled = true;
  els.exportBtn.textContent = 'Exporting…';
  try {
    await exportTasksFile();
  } catch (err) {
    console.warn('export failed', err);
    storeDialog('alert', 'Export failed: ' + (err && err.message ? err.message : String(err)));
  } finally {
    exporting = false;
    els.exportBtn.disabled = false;
    els.exportBtn.textContent = label;
  }
}

els.exportBtn.addEventListener('click', () => { runExport(); });

// ---------- Keyboard shortcuts ----------
// O2/B15 (v1.1.4): `n` opens New Task only for a plain `n`: no Ctrl, Meta or Alt, no key repeat, no IME composition (keyCode 229 too), an
// event nobody handled before, no open dialog at all (Settings, About, the item dialog and the Put back question, which is a modal of
// its own: a New Task dialog opened on top of it would leave it unanswerable behind), and the target and the focused element are not a
// field (input, textarea, select, contenteditable). Shift gives 'N', which opens nothing.
const isTypingTarget = (el) => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
window.addEventListener('keydown', (e) => {
  if (e.key !== 'n') return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.repeat || e.isComposing || e.keyCode === 229) return;
  if (e.defaultPrevented) return;
  if (document.querySelector('dialog[open]')) return;
  if (isTypingTarget(e.target) || isTypingTarget(document.activeElement)) return;
  e.preventDefault();
  openEditor();
});

// Enter in the amount or the Max field leaves the field, so its `change` stores the value (it never reset anything)
window.addEventListener("keypress", (e) => {
  const field = document.activeElement;
  if (e.key === "Enter" && (field === document.getElementById('particleCount') || field === document.getElementById('particleMax'))) {
    e.preventDefault();
    field.blur();
  }
  // B10 part 2 and B32 (v1.1.4): Enter saves only from the title or the due date, with the item dialog open and the Put back question
  // not. Everywhere else Enter does what the browser does: Cancel cancels, the cross closes, an attachment's cross asks, the
  // description adds a line, the Put back question's buttons answer it.
  else if (e.key === "Enter" && els.itemDialog.open && !putBackDialog.open && (e.target === els.titleInput || e.target === els.dueInput)) {
    e.preventDefault();
    //save
    els.saveItemBtn.click();
  }
});

// // ---------- Theme ----------
// function applyTheme(t) {
//   document.documentElement.setAttribute('data-theme', t === 'light' ? 'light' : 'dark');
//   state.theme = t;
//   localStorage.setItem('hw.theme', t);
//   // Update particle colors to match new theme
//   if (material) {
//     const p = PARTICLE_COLORS[t];
//     material.color.setHSL(p.h/360, p.s, p.l);
//     material.opacity = p.opacity;
//   }
// }
// (function initTheme(){
//   const stored = localStorage.getItem('hw.theme');
//   applyTheme(stored || (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
// })();
// els.themeToggle.addEventListener('click', () => applyTheme(state.theme === 'dark' ? 'light' : 'dark'));
// // window.addEventListener('keydown', (e)=>{ if(e.key.toLowerCase()==='t' && !els.itemDialog.open) els.themeToggle.click(); });

// ---------- Theme Toggle Button ----------
// Quick toggle cycles between preset themes that are light/dark counterparts
els.themeToggle.addEventListener('click', () => {
  // Get all themes and find current index
  const allThemes = getAllThemes();
  const activeThemeId = state.themeSystem.activeThemeId;
  const currentIndex = allThemes.findIndex(t => t.id === activeThemeId);
  
  // Find the next theme (cycle through)
  // Or toggle between light/dark if we're on a preset
  const currentTheme = getThemeById(activeThemeId);
  const isCurrentLight = isLightColor(currentTheme?.vars?.['--bg'] || '#0b1220');
  
  // Try to find a theme of opposite brightness
  let nextTheme = null;
  
  // First, look for a direct light/dark counterpart
  if (isCurrentLight) {
    // Find a dark theme
    nextTheme = allThemes.find(t => !isLightColor(t.vars?.['--bg'] || '#0b1220'));
  } else {
    // Find a light theme
    nextTheme = allThemes.find(t => isLightColor(t.vars?.['--bg'] || '#ffffff'));
  }
  
  // If no counterpart found, just cycle to next theme
  if (!nextTheme) {
    const nextIndex = (currentIndex + 1) % allThemes.length;
    nextTheme = allThemes[nextIndex];
  }
  
  if (nextTheme) {
    selectTheme(nextTheme.id);
  }
});


// Initial functions
(async function initApp(){
  await loadLocal();
  render();
  if(state.particles)initParticles();
})();
