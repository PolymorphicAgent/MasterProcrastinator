// ---------- Rendering ----------
function render() {
  
  revokeAllObjectURLs(); // clean up any old object URLs

  const filter = els.searchInput.value.trim().toLowerCase();
  const sort = state.sort;
  const active = state.tasks.filter(t => !t.completed);
  const done = state.tasks.filter(t => t.completed);

  if (sort === 'dueAsc') active.sort((a,b)=>(a.due||'').localeCompare(b.due||''));
  else if (sort === 'dueDesc') active.sort((a,b)=>(b.due||'').localeCompare(a.due||''));
  else if (sort === 'title') active.sort((a,b)=>sanitize(a.title).localeCompare(sanitize(b.title)));
  // manual: maintain stored order (implicit)

  const match = t => !filter || sanitize(t.title).toLowerCase().includes(filter);

  els.todoList.innerHTML = '';
  els.completedList.innerHTML = '';

  active.filter(match).forEach(t => els.todoList.appendChild(renderItem(t)));
  done.filter(match).forEach(t => els.completedList.appendChild(renderItem(t, true)));

  // render() only reads: hw.tasks is written by the commit in js/store.js and by nothing else (not by render, focus,
  // visibility changes, unload or the 20-minute tick)
  updateProgress();
  //TODO: toggle particles based on state.particles
}

function renderItem(task, isCompleted=false) {
  const li = els.template.content.firstElementChild.cloneNode(true);
  li.dataset.id = task.id;
  cardTasks.set(li, task); // handlers and the drop resolve this card to this task object, not to its data-id

  li.querySelector('.color-strip').style.background = task.color || 'var(--primary)';
  const handle = li.querySelector('.drag-handle');
  handle.setAttribute('draggable', 'true');

  const checkbox = li.querySelector('.check');
  checkbox.checked = !!task.completed;

  const iconEl = li.querySelector('.icon');
  if (task.iconId) {
    // show a small placeholder immediately, then fetch the blob
    iconEl.style.display = 'block';
    iconEl.src = ''; // placeholder
    getFileRecord(task.iconId).then(rec => {
      if (!rec || !rec.blob) return;
      const url = URL.createObjectURL(rec.blob);
      _objectURLs.add(url);
      iconEl.src = url;
      iconEl.alt = rec.name || '';
    }).catch(err => console.warn('icon load failed', err));
  } else {
    iconEl.src = 'img/placeholder.png';
    iconEl.style.display = 'block';
  }

  li.querySelector('.title').textContent = task.title || '(Untitled)';
  const dueEl = li.querySelector('.due');
  dueEl.textContent = formatDue(task.due);
  li.querySelector('.desc').innerHTML =
    simpleMarkdown((task.description || '').replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank">$1</a>'));


  // Attachments
  const attDiv = li.querySelector('.attachments');
  attDiv.innerHTML = '';
  for (const a of (Array.isArray(task.attachments) ? task.attachments : [])) {
    if (!isObj(a)) continue; // a null or a number in an attachments array is kept in storage and not shown
    const pill = document.createElement('a');
    pill.className = 'attachment-pill';
    pill.download = a.name || 'file';
    pill.title = a.name || 'file';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = ensurePathLength(a.name, 35) || 'file';
    // nameSpan.download = a.name || 'file';

    // placeholder image for non-image types
    const img = document.createElement('img');
    img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none"><rect width="24" height="24" rx="4" fill="#6d28d9"/><path d="M7 8h10v8H7z" fill="white"/></svg>`);

    const removeBtn = document.createElement('button');
    removeBtn.textContent = '✕';
    removeBtn.className = 'remove-attachment-btn';
    removeBtn.title = 'Remove this file';
    removeBtn.onclick = (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (confirm('Remove this attachment?')) {
        removeAttachment(task, a.id);
        }
    };

    // preview/download link
    const link = document.createElement('a');
    // link.textContent = '📎';
    link.title = 'Download';
    link.style.marginRight = '6px';
    link.onclick = async (e) => {
        e.stopPropagation();
        const rec = await getFileRecord(a.id);
        if (rec?.blob) {
        const url = URL.createObjectURL(rec.blob);
        const temp = document.createElement('a');
        temp.href = url;
        temp.download = rec.name;
        temp.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        }
    };

    pill.append(img, nameSpan, removeBtn);
    attDiv.appendChild(pill);

    // fetch the blob and populate href + thumbnail if image
    getFileRecord(a.id).then(rec => {
      if (!rec) return;
      const url = URL.createObjectURL(rec.blob);
      _objectURLs.add(url);
      pill.href = url;
      if ((rec.type || '').startsWith('image/')) img.src = url;
    }).catch(err => console.warn('attachment load failed:', err));
  }

  if (isCompleted) li.classList.add('completed');

  // Actions
  li.querySelector('.edit-btn').addEventListener('click', () => openEditor(task));
  li.querySelector('.duplicate-btn').addEventListener('click', () => duplicateTask(task));
  li.querySelector('.delete-btn').addEventListener('click', () => deleteTask(task));
  checkbox.addEventListener('change', () => {toggleComplete(task, checkbox.checked); updateProgress();});

  // Drag events
  li.addEventListener('dragstart', e => {
    li.classList.add('dragging');
    e.dataTransfer.setData('text/plain', task.id);
    e.dataTransfer.effectAllowed = 'move';
  });
  li.addEventListener('dragend', () => li.classList.remove('dragging'));

  return li;
}

setupDragAndDrop(els.todoList, false);     // Active list
setupDragAndDrop(els.completedList, true); // Completed list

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

const attachmentIdsOf = (task) => (Array.isArray(task?.attachments) ? task.attachments : []).filter(a => isObj(a) && a.id).map(a => a.id);

/** Unsaved input in the item dialog: a value Save would compute differs from the snapshot, or a file was chosen. */
function dialogHasUnsavedInput() {
  if (!dialogSnapshot) return false;
  if (els.iconInput.files?.length || els.filesInput.files?.length) return true;
  const now = formValues();
  return Object.keys(now).some(k => now[k] !== dialogSnapshot.values[k]);
}

const FILE_PLACEHOLDER_SVG = 'data:image/svg+xml;utf8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none"><rect width="24" height="24" rx="4" fill="#6d28d9"/><path d="M7 8h10v8H7z" fill="white"/></svg>`);

// The dialog's preview of the task's current icon and attachments (the dialog's copy of the task).
async function renderAttachmentPreview(task) {
  els.attachPreview.innerHTML = '';

  // Preview any existing attachments & icon
  if (task?.iconId) {
    const rec = await getFileRecord(task.iconId);
    if (rec) {
      const card = document.createElement('div'); card.className = 'preview-card';
      const img = document.createElement('img'); img.src = URL.createObjectURL(rec.blob);
      _objectURLs.add(img.src);
      const cap = document.createElement('div'); cap.textContent = 'Current icon';
      card.append(img, cap); els.attachPreview.appendChild(card);
    }
  }

  for (const a of (Array.isArray(task?.attachments) ? task.attachments : [])) {
    if (!isObj(a)) continue;
    const rec = await getFileRecord(a.id);
    if (rec) {
      const card = document.createElement('div');
      card.className = 'preview-card';
      const img = document.createElement('img');
      if ((rec.type || '').startsWith('image/')) img.src = URL.createObjectURL(rec.blob);
      // keep previous fallback
      else img.src = FILE_PLACEHOLDER_SVG;
      _objectURLs.add(img.src);
      const cap = document.createElement('div'); cap.textContent = ensurePathLength(a.name, 24);
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button'; // inside the form: without it the button submits, closes the dialog and saves
      removeBtn.textContent = '✕';
      removeBtn.className = 'remove-attachment-btn';
      removeBtn.title = 'Remove this file';
      removeBtn.onclick = (e) => {
        e.stopPropagation();
        if (!confirm('Remove this attachment?')) return;
        // The removal commits at once (staged removal is B9). The typed fields and the unsaved state stay as they are: the
        // dialog isn't opened again, only its preview is rebuilt, and the removed id leaves the dialog's copy of the task
        // and the snapshot so that a later Save can't bring it back.
        removeAttachment(editingTask, a.id, (result) => {
          if (result.status !== 'written') return;
          if (editingTask) {
            if (Array.isArray(editingTask.attachments)) editingTask.attachments = editingTask.attachments.filter(x => !(isObj(x) && x.id === a.id));
            if (result.ctx.assignedId) editingTask.id = result.ctx.assignedId;
          }
          if (dialogSnapshot) dialogSnapshot.attachmentIds = dialogSnapshot.attachmentIds.filter(id => id !== a.id);
          renderAttachmentPreview(editingTask);
        });
      };
      card.append(img, cap, removeBtn); els.attachPreview.appendChild(card);
    }
  }
}

async function openEditor(ref=null) {
  if (!taskCanMutate()) return; // the commit refuses too; this is before any file read
  const task = ref == null ? null : resolveTask(ref);
  if (ref != null && !task) return;
  // the dialog's copy of the task as read: it finds the task again in the fresh list, and it is what "save as a new task" copies
  editingTask = task ? JSON.parse(JSON.stringify(task)) : null;
  els.dialogTitle.textContent = task ? 'Edit Task' : 'New Task';

  els.titleInput.value = task?.title || '';
  els.dueInput.value = task?.due || '';
  els.descInput.value = task?.description || '';
  els.colorInput.value = task?.color || '#6d28d9';
  els.iconInput.value = '';
  els.filesInput.value = '';
  // the snapshot, before the first await: what the controls hold after the assignments above
  dialogSnapshot = { values: formValues(), iconId: task?.iconId || null, attachmentIds: attachmentIdsOf(task) };

  await renderAttachmentPreview(task);
  els.itemDialog.showModal();
  els.titleInput.focus();
}

/** Delete file records that this save wrote and that nothing references. */
function discardNewFiles(ids) {
  if (!ids.length) return;
  (async () => {
    for (const id of ids) await deleteFileById(id);
  })().catch(err => console.warn('cleanup failed', err));
}

// Saving an edit of a task that another tab deleted: nothing is written (item 4 of v1.1.2 asks whether to save it as a new task).
function onEditTargetMissing() {
  alert('This task was deleted in another tab.');
}

// Update
els.itemForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.itemDialog.returnValue === 'cancel') {
    itemDialog.close();
    return;
  }
  if (!taskCanMutate()) return; // before any file put
  const values = formValues();
  if (!values.title) return;
  // captured before any await: Cancel and a second click can change them
  const task = editingTask;
  const snap = dialogSnapshot;
  const iconFile = els.iconInput.files && els.iconInput.files[0] ? els.iconInput.files[0] : null;
  const chosen = els.filesInput.files ? [...els.filesInput.files] : [];

  // icon
  let newIconId = null;
  if (iconFile) newIconId = await putFileBlob(iconFile, iconFile.name, iconFile.type);

  // attachments
  const newAtt = [];
  for (const f of chosen) {
    const id = await putFileBlob(f, f.name, f.type);
    newAtt.push({ id, name: f.name, type: f.type });
  }
  const newFileIds = (newIconId ? [newIconId] : []).concat(newAtt.map(a => a.id));

  tasksCommit({
    name: task ? 'edit' : 'create',
    apply(list, ctx) {
      if (!task) {
        list.unshift(normalizeTaskItem({
          id: uid(),
          title: values.title, due: values.due, description: values.description, color: values.color,
          iconId: newIconId || null,
          attachments: newAtt,
          completed: false,
          createdAt: Date.now(),
        }));
        return list;
      }
      const i = findTaskIndex(list, task);
      if (i < 0) { ctx.missing = true; return null; }
      const cur = list[i];
      // patch only what the user changed; an untouched field stays as stored
      const patch = {};
      for (const k of ['title', 'due', 'description', 'color']) if (values[k] !== snap.values[k]) patch[k] = values[k];
      if (newIconId) patch.iconId = newIconId; // the icon counts as changed only when a file was chosen
      // appended to the fresh task's attachments, which include any that another tab added
      if (newAtt.length) patch.attachments = [...(Array.isArray(cur.attachments) ? cur.attachments : []), ...newAtt];
      if (!Object.keys(patch).length) return null; // a Save that changes nothing writes nothing
      list[i] = patchTaskItem(cur, patch);
      return list;
    },
    done(result) {
      if (result.ctx.missing) {
        discardNewFiles(newFileIds);
        els.itemDialog.close();
        onEditTargetMissing();
        return;
      }
      if (result.status === 'written' || result.status === 'noop' || result.status === 'failed') {
        els.itemDialog.close();
      } else {
        discardNewFiles(newFileIds); // refused or dropped: nothing references them
      }
    },
  });
});

// Remove one attachment from a task (the card's pill and the dialog's preview): a by-id patch on the fresh task. Its file
// record is deleted at once once the list is stored, but only if no task of the stored list references it.
function removeAttachment(taskRef, fileId, onDone) {
  const target = resolveTask(taskRef);
  if (!target) return;
  return tasksCommit({
    name: 'removeAttachment',
    apply(list, ctx) {
      const i = findTaskIndex(list, target);
      if (i < 0) { ctx.missing = true; return null; }
      const cur = list[i];
      if (!Array.isArray(cur.attachments)) return null;
      const next = cur.attachments.filter(a => !(isObj(a) && a.id === fileId));
      if (next.length === cur.attachments.length) return null;
      const hadId = typeof cur.id === 'string';
      list[i] = patchTaskItem(cur, { attachments: next });
      if (!hadId) ctx.assignedId = list[i].id;
      return list;
    },
    done(result) {
      if (result.status === 'written') releaseFiles([fileId], result.list);
      if (onDone) onDone(result);
    },
  });
}

/** The file ids that a task holds: its icon and its attachments. */
const filesOfTask = (t) => [t.iconId, ...(Array.isArray(t.attachments) ? t.attachments : []).map(a => isObj(a) ? a.id : null)].filter(id => typeof id === 'string' && id);

function deleteTask(ref, prompt=true) {
  const task = resolveTask(ref);
  if (!task || !taskCanMutate()) return;
  // a prompt ends the step: the mutation starts from the top (re-read, checks, patch, write) after it
  if (prompt && !confirm('Delete this task?')) return;
  tasksCommit({
    name: 'delete',
    apply(list, ctx) {
      const i = findTaskIndex(list, task);
      if (i < 0) { ctx.missing = true; return null; } // already deleted elsewhere
      ctx.removed = list.splice(i, 1)[0];
      return list;
    },
    done(result) {
      // delete the removed task's files that no task of the stored list still uses (never when the write failed)
      if (result.status === 'written' && result.ctx.removed) releaseFiles(filesOfTask(result.ctx.removed), result.list);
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
      const copy = JSON.parse(JSON.stringify(list[i]));
      copy.id = uid();
      copy.title = copy.title + ' (copy)';
      copy.completed = false;
      list.splice(i + 1, 0, normalizeTaskItem(copy));
      return list;
    },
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
      list[i] = patchTaskItem(list[i], { completed: !!isDone });
      return list;
    },
    // a refused or no-op toggle puts the checkbox back
    done(result) { if (result.status !== 'written') render(); },
  });
}

// ---------- Sorting & Filtering ----------
els.searchInput.addEventListener('input', render);
els.sortSelect.addEventListener('change', (e) => {
  state.sort = e.target.value;
  writeSetting('hw.sort', state.sort);
  render();
});

// ---------- Completed utilities ----------
els.clearCompletedBtn.addEventListener('click', () => {
  if (!taskCanMutate()) return;
  if (!confirm('Clear all completed tasks?')) return;
  // the tasks that are completed in this tab's list (the filter is ignored), taken after the prompt; one that another tab
  // completed meanwhile is not among them, and one that another tab un-completed stays
  const doomed = state.tasks.filter(t => t.completed);
  const ids = new Set(doomed.filter(t => typeof t.id === 'string').map(t => t.id));
  const texts = new Set(doomed.filter(t => typeof t.id !== 'string').map(t => JSON.stringify(t)));
  tasksCommit({
    name: 'clearCompleted',
    apply(list) {
      const next = list.filter(e => !(isObj(e) && e.completed && (typeof e.id === 'string' ? ids.has(e.id) : texts.has(JSON.stringify(e)))));
      return next.length === list.length ? null : next;
    },
  });
});

// ---------- Export/Import ----------
els.exportBtn.addEventListener('click', async () => {
  // Build full export object with attachments inlined
  const exportTasks = [];
  for (const t of state.tasks) {
    const tcopy = { ...t };
    // icon
    if (t.iconId) {
      const rec = await getFileRecord(t.iconId);
      if (rec && rec.blob) {
        tcopy.iconDataURL = await blobToDataURL(rec.blob);
        tcopy.iconName = rec.name;
        tcopy.iconType = rec.type;
      }
    }
    // attachments
    const outAtt = [];
    for (const a of t.attachments || []) {
      const rec = await getFileRecord(a.id);
      if (rec && rec.blob) {
        outAtt.push({
          name: rec.name,
          type: rec.type,
          dataURL: await blobToDataURL(rec.blob)
        });
      }
    }
    tcopy.attachments = outAtt;
    exportTasks.push(tcopy);
  }
  const blob = new Blob([JSON.stringify({ version:1, exportedAt: new Date().toISOString(), tasks: exportTasks }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'todo-list.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 3000);
});

// ---------- Keyboard shortcuts ----------
window.addEventListener('keydown', (e) => {
  if (e.key === 'n' && !els.itemDialog.open && els.searchInput !== document.activeElement) { e.preventDefault(); openEditor(); }
});

// fixes hitting reset on enter
window.addEventListener("keypress", (e) => {
  if (e.key === "Enter" && (document.activeElement === document.getElementById('particleCount'))) {
    // Cancel the default action
    e.preventDefault();
    
    //unfocus the element
    document.getElementById('particleCount').blur();

    //force-update particles
    document.getElementById('particleCount').value = document.getElementById('particleCount').value;
  }
  else if(e.key === "Enter" && els.itemDialog.open && els.descInput != document.activeElement){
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
