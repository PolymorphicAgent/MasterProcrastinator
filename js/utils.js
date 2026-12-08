// Revokes the list's object URLs (icons, attachment pills). The item dialog's previews are not among them (item 3: a render
// triggered by another tab's write must not blank an open dialog).
function revokeAllObjectURLs() {
  for (const u of _objectURLs) URL.revokeObjectURL(u);
  _objectURLs.clear();
}

function revokeDialogObjectURLs() {
  for (const u of _dialogObjectURLs) URL.revokeObjectURL(u);
  _dialogObjectURLs.clear();
}

// ---------- The notice (v1.1.2, item 14) ----------
// One element at the top of the main area (#notice) that lists what the user should know: unreadable data, file storage
// unavailable, a broken seal on load. A translucent rounded panel in the theme's variables; its buttons are styled like the
// existing ones and get their handlers here (no inline handler: the CSP forbids them). Text is set with textContent.

const NOTICE_UNREADABLE = "Your saved tasks couldn't be read; nothing was changed.";
const NOTICE_FILES = "File storage isn't available right now, so icons and attachments can't be shown or added. Your tasks are safe. Reload to try again.";
const NOTICE_SEAL_BROKEN = "Another tab running an older version changed your tasks. Close the site's other tabs, then reload.";

const noticeEntries = new Map(); // id -> { text, action: { label, onClick } | null }, in the order they were first shown

/** Show (or update) one notice entry: its row is created the first time and updated in place after that. */
function setNotice(id, text, action = null) {
  noticeEntries.set(id, { text, action });
  renderNotice(id);
}

/** Remove one notice entry, and only its row. */
function clearNotice(id) {
  if (!noticeEntries.delete(id)) return;
  const row = noticeRow(id);
  if (row) row.remove();
  updateNoticeVisibility();
}

function noticeRow(id) {
  const el = document.getElementById('notice');
  return el ? [...el.children].find((r) => r.dataset.notice === id) || null : null;
}

function updateNoticeVisibility() {
  const el = document.getElementById('notice');
  if (el) el.hidden = noticeEntries.size === 0;
}

/**
 * Bring the row of one entry up to date. There is one element per entry id: a row is created on the entry's first setNotice and
 * its text (and its button's label) is changed in place after that, so a button that has focus keeps it and a screen reader is
 * not told every entry again. A button is created only when its row has none yet, and its click handler reads the entry as it is
 * when the click comes.
 */
function renderNotice(id) {
  const el = document.getElementById('notice');
  if (!el) return;
  const entry = noticeEntries.get(id);
  let row = noticeRow(id);
  if (!row) {
    row = document.createElement('div');
    row.className = 'notice-entry';
    row.dataset.notice = id;
    row.appendChild(document.createElement('p'));
    el.appendChild(row);
  }
  row.querySelector('p').textContent = entry.text;
  let btn = row.querySelector('button');
  if (entry.action) {
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'secondary-btn';
      btn.addEventListener('click', (e) => {
        const current = noticeEntries.get(id);
        if (current && current.action) current.action.onClick(e);
      });
      row.appendChild(btn);
    }
    btn.textContent = entry.action.label;
  } else if (btn) {
    btn.remove();
  }
  updateNoticeVisibility();
}

/**
 * "Export raw data" (frozen, item 6): the raw strings of the keys that are unreadable at this moment, as a JSON file. It needs
 * neither `state` nor IndexedDB. If no key is unreadable it says so and writes no file.
 */
function exportRawData() {
  const out = buildRawExport((key) => localStorage.getItem(key), Date.now());
  if (!out) {
    storeDialog('alert', 'None of your saved data is unreadable right now, so there is nothing to export.');
    return;
  }
  const blob = new Blob([out.text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = out.name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

/** The page's hooks for js/store.js: the notices, adoption held back by the dialog or a drag (app.js adds the rest). */
storeUI.onUnreadable = () => setNotice('unreadable', NOTICE_UNREADABLE, { label: 'Export raw data', onClick: exportRawData });
storeUI.onReadable = () => clearNotice('unreadable');
storeUI.onSealBroken = () => setNotice('sealBroken', NOTICE_SEAL_BROKEN);
// B20 (item 10): a failed hw.tasks write (any setItem exception; the old seal is already back) tells the user, once for the
// action, and logs nothing. The change stays on screen and in memory, so Export includes it; the next mutation re-reads storage.
const STORAGE_FULL_ALERT = "Couldn't save: browser storage is full. Export your tasks now.";
storeUI.onWriteFailed = () => storeDialog('alert', STORAGE_FULL_ALERT);

// ---------- Persistence ----------
// hw.tasks is written only by the commit in js/store.js (tasksCommit): never from render, focus, visibility, unload or the
// tick. This file reads the list at load and moves legacy inline files into IndexedDB; the other keys are written by the
// handlers that change them.

/** Write one settings key (hw.sort, hw.particles, hw.autosaveAttachments). */
function writeSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.error('saving ' + key + ' failed', err);
  }
}

// The load (v1.1.2, item 5). hw.tasks is read and parsed before IndexedDB is opened, so a failed or slow open never leaves
// this tab holding an empty list. The list is drawn as soon as it is read; until the load has finished (`state.loaded`) the
// `loading` class makes the list's controls and New Task inert, and the commit refuses (js/store.js). IndexedDB opens in the
// background: the load waits for it only when an item holds inline data (the move needs it).
async function loadLocal() {
  document.body.classList.add('loading');
  const begin = storeLoadBegin(); // reads hw.tasks and checks its seal; sets state.tasks and state.unreadable
  if (begin.error) console.warn('loadLocal error', begin.error);
  state.sort = localStorage.getItem('hw.sort') || 'manual';
  // B27: the sort menu shows the stored sort (it used to stay on "Manual" while the saved sort was applied)
  if ([...els.sortSelect.options].some(o => o.value === state.sort)) els.sortSelect.value = state.sort;

  const as = localStorage.getItem('hw.autosaveAttachments');
  state.autosaveAttachments = as !== '0';
  document.getElementById("autosaveAttachmentsToggle").checked = state.autosaveAttachments;

  const ps = localStorage.getItem('hw.particles');
  state.particles = ps !== '0';
  document.getElementById("particlesToggle").checked = state.particles;

  document.getElementById("particleCount").value = parseInt(localStorage.getItem("hw.particlesCount")) || 3500;
  // hide/show particle count input
  let clst = document.getElementById("particleOpts").classList;
  if(state.particles){
    if(clst.contains("hidden"))clst.remove("hidden");
  }
  else {
    if(!clst.contains("hidden"))clst.add("hidden");
  }

  try {
    render(); // the list shows as soon as it is read
    openDB().catch(() => {}); // opens in the background; icons and attachments fill in when it has; a failure is noticed by openDB

    if (begin.pending) await begin.pending; // a seal mismatch is read again after 250 ms before it is declared
    if (!state.unreadable && state.tasks.some(holdsInlineData)) {
      try {
        await openDB(); // the move needs IndexedDB; a failure or a timeout skips it for this load
        await moveInlineFiles();
      } catch (err) {
        console.warn('inline files were not moved: file storage is unavailable', err);
      }
    }
  } finally {
    // In a `finally`: an error in the load's render or in the seal decision (it is still reported) must not leave the page inert
    // for good, with `loading` on and `state.loaded` false.
    state.loaded = true;
    document.body.classList.remove('loading'); // in the same step
  }
  // A write that another tab made during the load reached no listener (events before `state.loaded` are dropped): compare now
  storeResync();
}

/**
 * An item's inline icon: its iconDataURL, unless the item has an iconId (v1.1.2, R8). An item whose iconId is set holds no inline
 * icon, whatever iconDataURL it still has: the user chose that icon (or an earlier move stored it), and the leftover is never
 * moved over it (§4.4).
 */
const inlineIconOf = (task) => (task.iconId ? '' : task.iconDataURL || '');

/** An item that still holds inline data from before classic kept files in IndexedDB (the move needs IndexedDB for it). */
function holdsInlineData(task) {
  return !!inlineIconOf(task) || (Array.isArray(task.attachments) && task.attachments.some(a => isObj(a) && a.dataURL));
}

// Move legacy inlined data (iconDataURL, attachments[].dataURL) into IndexedDB. Today's semantics: an icon whose put fails
// stays inline, an attachment whose put fails is dropped (B24 changes that in v1.1.3). The result is one commit through
// the load-only entry of the store, and only when the move changed something: the patch deletes iconDataURL, iconName and
// iconType only on an item whose icon put succeeded, and replaces an attachment entry only while it still holds the same
// dataURL on the freshly read item.
async function moveInlineFiles() {
  const jobs = [];
  const writtenIds = []; // every record this move wrote
  for (const task of state.tasks) {
    const job = { task, icon: undefined, attachments: [] };
    if (inlineIconOf(task)) {
      try {
        const blob = dataURLToBlob(task.iconDataURL);
        job.icon = await putFileBlob(blob, task.iconName || 'icon', task.iconType || blob.type);
        writtenIds.push(job.icon);
      } catch (e) {
        console.warn('icon migration failed', e);
      }
    }
    if (Array.isArray(task.attachments)) {
      for (const a of task.attachments) {
        if (!isObj(a) || !a.dataURL) continue;
        try {
          const blob = dataURLToBlob(a.dataURL);
          const id = await putFileBlob(blob, a.name || 'file', a.type || blob.type);
          writtenIds.push(id);
          job.attachments.push({ dataURL: a.dataURL, ref: { id, name: a.name || 'file', type: a.type || blob.type } });
        } catch (e) {
          console.warn('attachment migration failed', e);
          job.attachments.push({ dataURL: a.dataURL, ref: null });
        }
      }
    }
    if (job.icon !== undefined || job.attachments.length) jobs.push(job);
  }
  if (!jobs.length) return;

  tasksCommit({
    name: 'inlineMove',
    loadOnly: true,
    apply(list) {
      let changed = false;
      for (const job of jobs) {
        const i = findTaskIndex(list, job.task);
        if (i < 0) continue;
        const cur = list[i];
        const patch = {};
        let remove;
        if (job.icon !== undefined && inlineIconOf(cur) && cur.iconDataURL === job.task.iconDataURL) { // an iconId set meanwhile wins (R8)
          patch.iconId = job.icon;
          remove = ['iconDataURL', 'iconName', 'iconType'];
        }
        if (job.attachments.length && Array.isArray(cur.attachments)) {
          // each entry that still holds the dataURL this move read is replaced by its result, in order (two entries may
          // hold the same bytes); one that holds anything else is another tab's change and stays
          const queue = job.attachments.slice();
          patch.attachments = cur.attachments.flatMap(a => {
            if (!isObj(a) || !a.dataURL) return [a];
            const k = queue.findIndex(x => x.dataURL === a.dataURL);
            if (k < 0) return [a];
            const [m] = queue.splice(k, 1);
            return m.ref ? [m.ref] : [];
          });
        }
        if (!Object.keys(patch).length) continue;
        list[i] = patchTaskItem(cur, patch, { remove });
        changed = true;
      }
      return changed ? list : null;
    },
    done(result) {
      // Records this move wrote that nothing in the stored list references (another tab moved the item first, or the item
      // is gone). Nothing is deleted when the write failed: the list in memory references them.
      if (result.status === 'written') releaseFiles(writtenIds, result.list);
      else if (result.status === 'noop') releaseFiles(writtenIds, readStoredTasks().list || []);
    },
  });
}

/** Delete the file records in `ids` that no task of `written` (the list just stored) references. */
function releaseFiles(ids, written) {
  const used = fileRefsOf(written);
  const unused = ids.filter(id => id && !used.has(id));
  if (!unused.length) return;
  (async () => {
    for (const id of unused) await deleteFileById(id);
  })().catch(err => console.warn('cleanup failed', err));
}

// ---------- Utilities ----------

// onLoad helper
function onPageLoad(){

    setInterval(periodicTasks, 20 * 60000); // Every 20 minutes

    // If this is the user's first visit, show the readme dialog
    if(!localStorage.noFirstVisit){
        showReadme();
        localStorage.noFirstVisit=true;
        localStorage.lastLoadedVersion = JSON.stringify(VERSION);
        return;
    }

    console.log("lastLoadedVersion: "+ localStorage.lastLoadedVersion);
    console.log("currentVersion: "+ JSON.stringify(VERSION));
    
    // Check if the current version is newer than the previous version
    if(VERSION.ver > JSON.parse(localStorage.lastLoadedVersion).ver){

        // Show the version readme
        showVersionReadme();

        // Save the current version
        localStorage.lastLoadedVersion = JSON.stringify(VERSION);
    }
}

// Run on the window's load event. This was an inline onload="onPageLoad()" on <body>; the CSP has no inline event
// handlers, so index.html carries none.
window.addEventListener('load', onPageLoad);

async function periodicTasks() {
    //console.log('Running at:', new Date().toLocaleTimeString());

    // Call render periodically so that due dates don't lag behind if the tab is left open overnight
    render();

    // TODO: Check for new version
    //  try {
    //     const resp = await fetch('/latest.json');
    //     if (!resp.ok) throw new Error('latest.json not found');
    //     const text = await resp.text();
    //     var latest = JSON.parse(text).latestVersion;
    // } catch (err) {
    //     //TODO: show user the error somehow
    // }

}



// formatDue helper
function parseDateLocal(iso) {
  // Parse "YYYY-MM-DD" into a local Date at midnight to avoid UTC shift issues.
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length < 3) return null;
  const [y, m, d] = parts;
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d); // local midnight
}

function formatDue(dueStr) {
  if (!dueStr) return '';
  const today = new Date(); today.setHours(0,0,0,0);
  const due = parseDateLocal(dueStr);
  if (!due) return '';
  // both `today` and `due` are local-midnight dates -> differences are integer multiples of days
  const diffDays = Math.round((due - today) / 86400000);
  const nice = due.toLocaleDateString(undefined, { year:'numeric', month:'short', day:'numeric' });
  if (diffDays < 0) return `${nice} • overdue`;
  if (diffDays === 0) return `${nice} • due today`;
  if (diffDays === 1) return `${nice} • due tomorrow`;
  return `${nice} • in ${diffDays} days`;
}

function ensurePathLength(inpString, length){
    if(inpString.length > length){
        // get the difference in length
        let diff = inpString.length-length;

        // remove diff characters after the fifth character of prefix
        return inpString.substring(0, 6) + "..." + inpString.substring(6+diff+3);
    }
    else return inpString;
}

function simpleMarkdown(md) {
  return md
    .replace(/^### (.*$)/gim, '<h3>$1</h3>')
    .replace(/^## (.*$)/gim, '<h2>$1</h2>')
    .replace(/^# (.*$)/gim, '<h1>$1</h1>')
    .replace(/^\> (.*$)/gim, '<blockquote>$1</blockquote>')
    .replace(/\*\*(.*?)\*\*/gim, '<b>$1</b>')
    .replace(/\*(.*?)\*/gim, '<i>$1</i>')
    .replace(/`([^`]+)`/gim, '<code>$1</code>')
    .replace(/^\s*[-*] (.*$)/gim, '<ul><li>$1</li></ul>')
    .replace(/\n$/gim, '<br>')
    .replace(/\[(.*?)\]\((.*?)\)/gim, '<a href="$2" target="_blank">$1</a>');
}

async function showReadme() {
  const modal = document.getElementById('readmeModal');
  const content = document.getElementById('readmeContent');
  const title = document.getElementById('readmeDialogTitle');
  title.innerHTML = 'ℹ️ About';
  content.innerHTML = 'Loading...';

  try {
    const resp = await fetch('ABOUT.md');
    if (!resp.ok) throw new Error('ABOUT.md not found');
    const text = await resp.text();
    content.innerHTML = marked.parse(text);
  } catch (err) {
    content.innerHTML = `<p style="color:red">Error loading About page: ${err.message}</p>`;
    title.innerHTML = `Error`;
    title.style = "color:red; "+title.style;
  }

  modal.showModal();
}

async function showVersionReadme() {
  const modal = document.getElementById('readmeModal');
  const content = document.getElementById('readmeContent');
  const title = document.getElementById('readmeDialogTitle');
  content.innerHTML = 'Loading...';

  try {
    const path = '/version-readmes/'+VERSION.major+'.'+VERSION.minor+'.md';
    const resp = await fetch(path);
    if (!resp.ok) throw new Error('Version README not found at '+path);
    const text = await resp.text();
    content.innerHTML = marked.parse(text);
    title.innerHTML = path;
  } catch (err) {
    content.innerHTML = `<p style="color:red">Error loading Version README: ${err.message}</p>`;
    title.innerHTML = `Error`;
    title.style = "color:red; "+title.style;
  }

  modal.showModal();

}

function sanitize(str){ return (str || '').toString(); }

function updateProgress() {
  const done = state.tasks.filter(t => t.completed).length;
  const total = state.tasks.length;
  const percent = total > 0 ? (done / total) * 100 : 0;
  document.getElementById("progressBar").style.width = percent + "%";
}

/* ---------- IndexedDB helpers for storing file Blobs ---------- */
// IndexedDB opens with a timeout (Safari has shipped opens that never settle). A failure or a timeout means file storage is
// unavailable for this page load: the promise settles (rejected) and is cached, nothing retries until a reload.
const DB_OPEN_TIMEOUT_MS = 5000;

function openDB() {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fileStorageFailed();
      reject(error || new Error('IndexedDB open failed'));
    };
    timer = setTimeout(() => fail(new Error('IndexedDB open timed out')), DB_OPEN_TIMEOUT_MS);
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      fail(err);
      return;
    }
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('files')) {
        // store objects shaped { id: string, blob: Blob, name: string, type: string }
        db.createObjectStore('files', { keyPath: 'id' });
      }
    };
    req.onsuccess = e => {
      if (settled) { // it opened after the timeout: file storage stays unavailable for this load
        try { e.target.result.close(); } catch (err) { /* nothing to do */ }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(e.target.result);
    };
    req.onerror = e => fail(e.target.error);
  });
  _dbPromise.catch(() => {}); // callers handle the rejection; this one only keeps it from being reported as unhandled
  return _dbPromise;
}

const FILE_STORAGE_ALERT = NOTICE_FILES;

function fileStorageFailed() {
  state.filesUnavailable = true;
  setNotice('files', NOTICE_FILES);
}

/** For a file action: if file storage has failed, say why (an alert) and return true. */
function alertIfFilesUnavailable() {
  if (!state.filesUnavailable) return false;
  storeDialog('alert', FILE_STORAGE_ALERT);
  return true;
}

function generateFileId() {
  return 'f_' + Math.random().toString(36).slice(2, 10);
}

async function putFileBlob(blob, name = 'file', type = '') {
  const db = await openDB();
  const id = generateFileId();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    store.put({ id, blob, name, type });
    tx.oncomplete = () => resolve(id);
    tx.onabort = tx.onerror = () => reject(tx.error || new Error('putFileBlob failed'));
  });
}

async function getFileRecord(id) {
  if (!id) return null;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readonly');
    const store = tx.objectStore('files');
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function deleteFileById(id) {
  if (!id) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* Helpers to convert between dataURL and Blob (for import/export) */
function dataURLToBlob(dataURL) {
  const parts = dataURL.split(',');
  const header = parts[0];
  const data = parts[1];
  const isBase64 = header.indexOf('base64') !== -1;
  const mime = (header.match(/:(.*?);/) || [,'application/octet-stream'])[1];
  let byteString;
  if (isBase64) byteString = atob(data);
  else byteString = decodeURIComponent(data);
  const ia = new Uint8Array(byteString.length);
  for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
  return new Blob([ia], { type: mime });
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

// The task object each card was rendered from (handlers and the drop resolve a card to its task by object, not by data-id)
const cardTasks = new WeakMap();

// Setup drag-and-drop for reordering and moving between lists
function setupDragAndDrop(listEl, completedFlag) {
  ['dragover', 'drop'].forEach(evt => {
    listEl.addEventListener(evt, (e) => {
      e.preventDefault();
      const dragging = document.querySelector('.todo-item.dragging');
      // Drag is off while the filter is non-empty and in the active list while it is sorted (B22): a dispatched event moves
      // nothing. (A card that is already being dragged when this turns on is cancelled by the filter or sort change itself,
      // cancelDrag in app.js.)
      if (!dragging || !dragAllowed(completedFlag)) return;

      const after = getDragAfterElement(listEl, e.clientY);

      if (evt === 'dragover') {
        if (after == null) listEl.appendChild(dragging);
        else listEl.insertBefore(dragging, after);
      }

      if (evt === 'drop') {
        // A drop is a by-id move patch on the freshly read list (through the commit), never a rebuild from the visible
        // cards: the task goes before the next card of this list, or after the previous one, or to the end.
        const task = cardTasks.get(dragging);
        const beforeTasks = [], afterTasks = [];
        for (let n = dragging.nextElementSibling; n; n = n.nextElementSibling) { const t = cardTasks.get(n); if (t) beforeTasks.push(t); }
        for (let p = dragging.previousElementSibling; p; p = p.previousElementSibling) { const t = cardTasks.get(p); if (t) afterTasks.push(t); }
        if (!task) { render(); return; }
        tasksCommit({
          name: 'drop',
          apply(list, ctx) {
            const to = moveTaskInList(list, task, { before: beforeTasks, after: afterTasks });
            if (to < 0) { ctx.missing = true; return null; }
            // a drop between lists also changes `completed`; a reorder alone only gives an id-less task its id
            // (a content change: stamped, completedAt = now or null, item 8)
            const now = Date.now();
            list[to] = !!list[to].completed !== completedFlag
              ? patchTaskItem(list[to], { completed: completedFlag, completedAt: completedFlag ? now : null }, { stamp: now })
              : withTaskId(list[to]);
            return list;
          },
          // anything but a write puts the DOM back
          done(result) { if (result.status !== 'written') render(); },
        });
      }
    });
  });
}

function getDragAfterElement(container, y) {
  const items = [...container.querySelectorAll('.todo-item:not(.dragging)')];
  return items.reduce((closest, child) => {
    const box = child.getBoundingClientRect();
    const offset = y - box.top - box.height/2;
    if (offset < 0 && offset > closest.offset) return { offset, element: child };
    else return closest;
  }, { offset: Number.NEGATIVE_INFINITY }).element;
}