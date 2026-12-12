// The list's object URLs (icons, attachment pills) live in `_listURLs` (js/globals.js): one URL per stored file and type, made by the
// first card that needs it and kept across draws. The item dialog's previews are not among them (item 3: a render triggered by
// another tab's write must not blank an open dialog); they have their own set, below.

/**
 * The list's URL for a typed copy of a stored file's blob: the one already made for this id and type, or a new one that is kept (v1.1.4,
 * item 24). A card's icon, its pill and its thumbnail, and the cards of a duplicate, share one URL for a safe image. Only a continuation
 * that has passed its card's `isCurrent()` check calls this (B30), so an older draw neither makes nor takes a URL.
 */
function listObjectURL(id, blob, type) {
  let byType = _listURLs.get(id);
  if (!byType) {
    byType = new Map();
    _listURLs.set(id, byType);
  }
  let url = byType.get(type);
  if (!url) {
    url = URL.createObjectURL(new Blob([blob], { type }));
    byType.set(type, url);
  }
  return url;
}

/** Revokes every list URL of a file whose id isn't in `keepIds` (the ids that the draw just made reads for) and forgets it. */
function revokeUnusedListURLs(keepIds) {
  for (const [id, byType] of _listURLs) {
    if (keepIds.has(id)) continue;
    for (const url of byType.values()) URL.revokeObjectURL(url);
    _listURLs.delete(id);
  }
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

// Items that still hold files that couldn't be moved into storage (B24, v1.1.3, item 7). The notice names the causes this load
// recorded (state.inlineCauses) and offers the same Export as the header's button. It is present while any item of state.tasks
// holds inline data once the load has finished, and gone when none does (updateInlineNotice, called by render()).
function inlineNoticeText() {
  return "Some tasks still hold files that couldn't be moved into storage, because " + inlineCauseText(state.inlineCauses) +
    ". They can't be changed until a reload moves them. Export your tasks to keep a copy.";
}

/** The alert of an action that an item with unmoved inline data refuses (the gate in each commit, and openEditor). */
function inlineReadOnlyMessage() {
  return "This task still holds files that couldn't be moved into storage (" + inlineCauseText(state.inlineCauses) +
    "), so it can't be changed until a reload moves them. You can still export it, or delete it.";
}

function updateInlineNotice() {
  if (!state.loaded) return; // the move may still be running: the notice is judged once the load has finished
  if (state.tasks.some((t) => isObj(t) && holdsInlineData(t))) setNotice('inline', inlineNoticeText(), { label: 'Export', onClick: () => runExport() });
  else clearNotice('inline');
}

const noticeEntries = new Map(); // id -> { text, action: { label, onClick } | null }, in the order they were first shown

/**
 * Show (or update) one notice entry: its row is created the first time and updated in place after that. An entry set again to the
 * text and the button label it already has changes nothing in the row (v1.1.3, R7): the page sets the inline notice on every draw, and
 * a draw that didn't change its cause must not touch the aria-live region. The entry itself is replaced, so the click handler goes on
 * reading the newest onClick.
 */
function setNotice(id, text, action = null) {
  const before = noticeEntries.get(id);
  noticeEntries.set(id, { text, action });
  if (before && before.text === text && (before.action ? before.action.label : null) === (action ? action.label : null) && noticeRow(id)) return;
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

/**
 * The settings write (v1.1.4, item 10): the one way a settings key is written (hw.sort, hw.particles, hw.particlesCount,
 * hw.particlesMax, mp.classic). `value === null` removes the key, any other value is written as a string. Both are inside try/catch:
 * a full storage (or one that refuses writes) shows the save-failure message and logs nothing, and the function returns false. A
 * handler writes first and changes its state only on true; on false its control goes back to the value it showed before.
 */
function writeSetting(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
    return true;
  } catch (err) {
    storeDialog('alert', STORAGE_FULL_ALERT);
    return false;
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

  const ps = localStorage.getItem('hw.particles');
  state.particles = ps !== '0';
  document.getElementById("particlesToggle").checked = state.particles;

  // B14: the count and Max as the stored strings give them (js/store.js), before the first scene is made; nothing is written
  const amounts = particleSettingsOf(localStorage.getItem('hw.particlesCount'), localStorage.getItem('hw.particlesMax'));
  state.particlesCount = amounts.count;
  state.particlesMax = amounts.max;
  const countField = document.getElementById('particleCount');
  countField.max = amounts.max;
  countField.value = amounts.count;
  document.getElementById('particleMax').value = amounts.max;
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
        state.inlineCauses.add('unavailable'); // the open failed or timed out (or the move itself threw): the move was skipped for this load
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
  updateInlineNotice(); // the items that still hold inline data after the move (render() keeps it up to date from now on)
  processDueDeletes(); // due entries of mp.pendingDeletes (item 3); the load doesn't wait for it, and it never rejects
}

/**
 * Start a clean-up delete of each of these file records (§4.4, §4.8): records that an attempt wrote and that nothing ever
 * referenced (a failed or expired put, a refused or cancelled commit, a lost compare-and-swap). Each delete is its own call, started
 * at once, never aborted and never awaited, so one that fails doesn't stop the others and a commit that is slow to finish doesn't
 * make them give up. A failure is logged with console.warn.
 */
function cleanUpFiles(ids) {
  for (const id of new Set(ids)) {
    if (!id) continue;
    deleteFileById(id).catch((err) => console.warn('cleanup of ' + id + ' failed', err));
  }
}

// Move legacy inlined data (iconDataURL, attachments[].dataURL) into IndexedDB (B24, §4.4: frozen). It runs on every load where an
// item still holds inline data and the open resolved. Per item, in list order: everything is decoded first (a failure makes the
// item unmovable for this load, cause "unreadable", and nothing is put for it), the ids are chosen, then the puts run one after
// another, the icon first and then each inline attachment in its order. A failed put starts clean-up deletes of the item's records
// and leaves its inline fields byte for byte (the cause comes from fileCauseOf); the first expiry (TimeoutError) ends the move for
// this load: the item in flight and every item not yet tried count as failed ("unavailable"). One commit, `loadOnly` and
// `revertOnFail`, patches only the items whose puts all succeeded, with a compare-and-swap per entry on the freshly read item
// (the patch deletes iconDataURL, iconName and iconType only while the identical iconDataURL is still there, and replaces an
// attachment entry only while it still holds the same dataURL). A failure of the move goes to console.warn, and the notice tells
// the user. state.inlineCauses holds the causes this load recorded.
async function moveInlineFiles() {
  const causes = state.inlineCauses;
  const jobs = []; // the items whose puts all succeeded
  let ended = false; // a put expired: the move ends for this load
  for (const task of state.tasks) {
    if (!holdsInlineData(task)) continue;
    if (ended) { causes.add('unavailable'); continue; }
    const plan = [];
    try {
      if (inlineIconOf(task)) {
        const blob = dataURLToBlob(task.iconDataURL);
        plan.push({ icon: true, blob, name: task.iconName || 'icon', type: task.iconType || blob.type });
      }
      for (const a of (Array.isArray(task.attachments) ? task.attachments : [])) {
        if (!isInlineAttachment(a)) continue;
        const blob = dataURLToBlob(a.dataURL);
        plan.push({ icon: false, dataURL: a.dataURL, blob, name: a.name || 'file', type: a.type || blob.type });
      }
    } catch (e) {
      console.warn('inline files could not be read; the item stays as it is', e);
      causes.add('unreadable');
      continue;
    }
    for (const p of plan) p.id = generateFileId(); // every id is chosen before any put of the item
    const job = { task, icon: undefined, attachments: [], ids: plan.map((p) => p.id) };
    let failure = null;
    for (const p of plan) {
      try {
        await putFileBlob(p.blob, p.name, p.type, p.id, FILE_PUT_DEADLINE_MS);
      } catch (e) {
        failure = e;
        break;
      }
      if (p.icon) job.icon = p.id;
      else job.attachments.push({ dataURL: p.dataURL, ref: { id: p.id, name: p.name, type: p.type } });
    }
    if (failure) {
      console.warn('inline files were not moved for one item; it stays as it is', failure);
      causes.add(fileCauseOf(failure));
      cleanUpFiles(job.ids); // the records already written for this item (and the one that failed or expired)
      if (failure.name === 'TimeoutError') ended = true;
      continue;
    }
    jobs.push(job);
  }
  if (!jobs.length) return;
  const writtenIds = jobs.flatMap((j) => j.ids);

  tasksCommit({
    name: 'inlineMove',
    loadOnly: true,
    revertOnFail: true, // a failed write changes nothing on screen and shows no alert (the notice tells the user)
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
          let matched = 0;
          const next = cur.attachments.flatMap(a => {
            if (!isInlineAttachment(a)) return [a];
            const k = queue.findIndex(x => x.dataURL === a.dataURL);
            if (k < 0) return [a];
            const [m] = queue.splice(k, 1);
            matched++;
            return [m.ref];
          });
          if (matched) patch.attachments = next; // nothing matched (another tab moved the item first): the item is not touched
        }
        if (!Object.keys(patch).length) continue;
        list[i] = patchTaskItem(cur, patch, { remove });
        changed = true;
      }
      return changed ? list : null;
    },
    done(result) {
      if (result.status === 'written') {
        // the records that the stored list doesn't reference (a lost compare-and-swap: another tab moved the item first, or it is gone)
        const used = fileRefsOf(result.list);
        cleanUpFiles(writtenIds.filter((id) => !used.has(id)));
      } else if (result.status === 'failed') {
        // the hw.tasks write failed (item 4's revertOnFail): the list read, which still holds the inline data, is adopted and drawn
        // again, every item the move tried gets the cause "full", and all its records are deleted. A failure without readRaw is
        // Put back's own write failing: it has drawn its list and shown its alert, and the move only cleans up and records the cause.
        storeAdoptFailedRead(result);
        causes.add('full');
        cleanUpFiles(writtenIds);
      } else {
        cleanUpFiles(writtenIds); // noop, refused, error: state.tasks was never changed and nothing references these records
      }
      updateInlineNotice();
    },
  });
}

// ---------- Deferred deletion: the due entries of mp.pendingDeletes (v1.1.3, roadmap §4.8, item 3) ----------

let dueRun = null; // the run that is going, or null

/**
 * Delete the files whose entries in mp.pendingDeletes are due, if nothing uses them. Runs at the end of the load and from the 20-minute
 * tick; the load never waits for it. It returns a promise of its run (a call made while one is going returns that one) and never
 * rejects: every failure is logged with console.warn. It does nothing before the load has finished, or while the list is unreadable
 * or file storage is down. The rules (brief item 3):
 *   - it awaits openDB() (a failure ends the run) and the settle (storeSettled) before its first read, before each entry's check and
 *     before the final removal; after each await it reads storage synchronously and decides with nothing awaited before it starts the
 *     delete, so an entry's check and its delete transaction are made in one task;
 *   - an entry that isn't an object with a file id and a finite notBefore is dropped without a delete;
 *   - a due entry is done, with no delete, when hw.tasks or mp.protectedFiles references its id, or when the fresh queue holds
 *     another entry for that id that is still in the future (the latest entry decides: a file goes no sooner than 24 h after its last
 *     release); otherwise the record is deleted (aborting after 5 s) and a failure stops the run, keeping that entry and the rest;
 *   - it stops, deleting nothing more, when hw.tasks is unreadable or its seal doesn't match, when this tab is deciding a seal mismatch
 *     or the Put back question is open, when hw.tasksSealBroken holds a finite number within 24 h of now (either way; R6), or when
 *     mp.protectedFiles is present and isn't a JSON array;
 *   - it writes only at the end, once, and only the removal of the entries it processed (matched against a fresh read of the queue;
 *     entries appended meanwhile stay). With nothing due and nothing to drop it writes nothing.
 */
function processDueDeletes() {
  if (dueRun) return dueRun;
  if (!state.loaded || state.unreadable || state.filesUnavailable) return Promise.resolve();
  dueRun = runDueDeletes()
    .catch((err) => console.warn('deferred deletion failed', err))
    .finally(() => { dueRun = null; });
  return dueRun;
}

/**
 * Can the processor trust the stored list now? These are its stop rules about hw.tasks and this tab's own state: the list must be
 * readable, its seal must match (`expectedSeal` is sealOf of its string), and this tab must not be deciding a seal mismatch or
 * asking the Put back question. An absent or '' list is an empty list with nothing to check; a missing seal is accepted only
 * when the list is the one this tab holds (a failed write removed the seal: nothing was replaced).
 *
 * It also waits 24 h after a broken seal (v1.1.3, R6): a classic 1.0 tab's write leads to the marker hw.tasksSealBroken (a load of a
 * 1.1 tab writes it and reseals), and within that window another 1.1 tab may still put back a list that references a file which the
 * 1.0 list dropped. A marker within 24 h of now stops the run, whether it lies behind or ahead (a clock set back); one that isn't a
 * finite number is ignored.
 */
function dueDeletesMayRead(read, expectedSeal) {
  if (read.kind === 'unreadable') return false;
  if (storeDeciding || storeQuestionOpen || storeAsked) return false;
  if (storeMarkerHold()) return false; // this page's own marker write failed (B33): it waits 24 h on performance.now()
  const marker = storeMarker();
  if (marker !== null && marker !== '') {
    const at = Number(marker);
    if (Number.isFinite(at) && Math.abs(Date.now() - at) < FILE_DELETE_DELAY_MS) return false;
  }
  if (read.kind !== 'list') return true;
  const seal = localStorage.getItem(TASKS_SEAL_KEY);
  if (seal === expectedSeal) return true;
  return seal === null && !!storeLastSealed && storeLastSealed.raw === read.raw;
}

async function runDueDeletes() {
  await openDB(); // a failure or a timeout ends the run (it is logged by dueRun's catch)
  await storeSettled();
  const first = readQueueForRun();
  if (!first) return;
  const plan = planDueDeletes(first, Date.now());
  if (!plan.due.length && !plan.dropped.length) return; // nothing due and nothing to drop: nothing is written

  const done = []; // the entries whose delete succeeded, or that needed none
  let seen = null; // hw.tasks as last read: { raw, read, seal, refs }; hw.tasks can be 5 MB, so it is parsed again only when its string changed
  for (const entry of plan.due) {
    await storeSettled();
    // from here to the call of deleteFileById nothing is awaited: the checks and the delete's transaction share one task
    const raw = localStorage.getItem(TASKS_KEY);
    if (!seen || seen.raw !== raw) {
      const read = { raw, ...parseStoredList(raw) };
      seen = { raw, read, seal: sealOf(raw === null ? '' : raw), refs: read.list ? fileRefsOf(read.list) : new Set() };
    }
    if (!dueDeletesMayRead(seen.read, seen.seal)) break;
    const protectedFiles = readProtectedFiles();
    if (!protectedFiles.ok) break;
    const queue = readQueueForRun();
    if (!queue) break; // the queue became unreadable meanwhile: nothing is deleted or removed any more
    const now = Date.now();
    if (seen.refs.has(entry.id) || protectedFiles.ids.has(entry.id) || queueHoldsLaterEntry(queue, entry.id, now)) {
      done.push(entry);
      continue;
    }
    try {
      await deleteFileById(entry.id, { abortOnDeadline: true });
    } catch (err) {
      console.warn('deferred deletion of ' + entry.id + ' failed; it stays queued', err);
      break;
    }
    done.push(entry);
  }

  if (!done.length && !plan.dropped.length) return;
  await storeSettled();
  const result = listKeyCommit(PENDING_DELETES_KEY, (fresh) => removeQueueEntries(fresh, done, plan.dropped), { onUnreadable: 'skip' });
  if (result.status === 'failed') console.warn(PENDING_DELETES_KEY + " couldn't be written; the processed entries stay queued");
}

/** mp.pendingDeletes as a list for a run, or null when it is absent, '' or unreadable (then a run writes nothing). */
function readQueueForRun() {
  let raw;
  try { raw = localStorage.getItem(PENDING_DELETES_KEY); } catch (e) { return null; }
  const read = parseStoredList(raw);
  return read.kind === 'list' ? read.list : null;
}

// ---------- Utilities ----------

// onLoad helper
function onPageLoad(){

    setInterval(periodicTasks, 20 * 60000); // Every 20 minutes

    // If this is the user's first visit, show the readme dialog
    if(!localStorage.noFirstVisit){
        showReadme();
        // a failed write (a full or blocked storage) is silent; the About page then shows again at the next load
        try {
            localStorage.noFirstVisit=true;
            localStorage.lastLoadedVersion = JSON.stringify(VERSION);
        } catch (err) { /* nothing to tell the user: the next load tries again */ }
        return;
    }

    console.log("lastLoadedVersion: "+ localStorage.lastLoadedVersion);
    console.log("currentVersion: "+ JSON.stringify(VERSION));

    // Check if the current version is newer than the previous version (B4, v1.1.4). A stored value that is absent, isn't JSON, or
    // isn't an object with a finite number `ver` counts as older: the notes show once and the version is recorded. The same or a
    // newer stored version shows nothing and writes nothing.
    let previous = -Infinity;
    try {
        const stored = JSON.parse(localStorage.lastLoadedVersion);
        if (stored !== null && typeof stored === 'object' && Number.isFinite(stored.ver)) previous = stored.ver;
    } catch (err) { /* absent or not JSON: older */ }
    if(VERSION.ver > previous){

        // Show the version readme
        showVersionReadme();

        // Save the current version; a failed write is silent and the notes show again at the next load
        try {
            localStorage.lastLoadedVersion = JSON.stringify(VERSION);
        } catch (err) { /* the next load tries again */ }
    }
}

// Run on the window's load event. This was an inline onload="onPageLoad()" on <body>; the CSP has no inline event
// handlers, so index.html carries none.
window.addEventListener('load', onPageLoad);

async function periodicTasks() {
    //console.log('Running at:', new Date().toLocaleTimeString());

    // Call render periodically so that due dates don't lag behind if the tab is left open overnight
    render();

    processDueDeletes(); // due entries of mp.pendingDeletes (item 3)

    // TODO: Check for new version
    //  try {
    //     const resp = await fetch('latest.json');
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

/** The error shown in the About and notes dialogs: a red <p> with the message as text, and "Error" as the title (v1.1.3, item 11). */
function showReadmeError(content, title, message) {
  const p = document.createElement('p');
  p.style.color = 'red';
  p.textContent = message;
  content.replaceChildren(p);
  title.textContent = 'Error';
  title.style.color = 'red';
}

async function showReadme() {
  const modal = document.getElementById('readmeModal');
  const content = document.getElementById('readmeContent');
  const title = document.getElementById('readmeDialogTitle');
  title.textContent = 'ℹ️ About';
  title.style.color = ''; // a later success shows the title as it is, not red from an earlier error
  content.textContent = 'Loading...';

  try {
    const resp = await fetch('ABOUT.md');
    if (!resp.ok) throw new Error('ABOUT.md not found');
    const text = await resp.text();
    content.innerHTML = marked.parse(text); // ABOUT.md is the site's own file
  } catch (err) {
    showReadmeError(content, title, 'Error loading About page: ' + err.message);
  }

  modal.showModal();
}

async function showVersionReadme() {
  const modal = document.getElementById('readmeModal');
  const content = document.getElementById('readmeContent');
  const title = document.getElementById('readmeDialogTitle');
  content.textContent = 'Loading...';

  try {
    const path = 'version-readmes/'+VERSION.major+'.'+VERSION.minor+'.md'; // relative, as ABOUT.md is (B17: a site under a path still finds it)
    const resp = await fetch(path);
    if (!resp.ok) throw new Error('Version README not found at '+path);
    const text = await resp.text();
    content.innerHTML = marked.parse(text); // the version notes are the site's own files
    title.textContent = path;
    title.style.color = '';
  } catch (err) {
    showReadmeError(content, title, 'Error loading Version README: ' + err.message);
  }

  modal.showModal();

}

// A task's title as the sort and the filter read it: the string, or '' for anything else (v1.1.3, R10: an object whose toString isn't
// callable made `.toString()` throw, and no task was drawn on any load). Nothing is written back.
function sanitize(str){ return typeof str === 'string' ? str : ''; }

/**
 * What a card and the item dialog show of a text field of a stored task (v1.1.3, R10): the value when it is a non-empty string, else
 * `fallback`. A hand edit or an odd import can leave any type in a field, and the draw must not stop on it; the stored value is never
 * changed by being shown (Save patches only what the form changed).
 */
function textOr(value, fallback) { return typeof value === 'string' && value ? value : fallback; }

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

/** An error with a name, as the deadline errors have it (DOMException's names, without its constructor). */
function namedError(name, message) {
  const e = new Error(message);
  e.name = name;
  return e;
}

/**
 * Store a blob under an id the caller chose before the put (v1.1.3, item 1: so an attempt knows every id it may have written, and a
 * put that times out can still be cleaned up). It rejects without writing when the id isn't a file id. It settles once, on the
 * first of: the put request's error, the transaction's abort (rejects with tx.error, or an AbortError when that is null), its
 * complete (resolves with the id), a synchronous throw from transaction() or put() (a QuotaExceededError of a full disk comes
 * this way in some browsers), or the deadline, which runs from the transaction's creation. On expiry it aborts the transaction
 * inside try/catch (an InvalidStateError means the write may already be committing), starts a clean-up delete of the id at once
 * (IndexedDB runs it only after the aborted or committing transaction has finished, so a late commit leaves nothing behind) and
 * rejects with a TimeoutError. Every settle clears the timer, and a put that completed is never aborted. tx.error is read only in
 * onabort: while an error event is dispatched the transaction hasn't aborted yet, so it is still null there.
 */
async function putFileBlob(blob, name = 'file', type = '', id, deadlineMs = FILE_PUT_DEADLINE_MS) {
  if (!isFileId(id)) throw new Error('putFileBlob: not a file id');
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let tx = null;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    try {
      tx = db.transaction('files', 'readwrite');
      tx.oncomplete = () => settle(resolve, id);
      tx.onabort = () => settle(reject, tx.error || namedError('AbortError', 'The transaction was aborted'));
      timer = setTimeout(() => {
        if (settled) return;
        try { tx.abort(); } catch (e) { /* InvalidStateError: it may be committing; the delete below removes the record either way */ }
        deleteFileById(id).catch((err) => console.warn('cleanup of a timed-out put failed', err)); // never aborted, never awaited
        settle(reject, namedError('TimeoutError', 'Storing a file timed out'));
      }, deadlineMs);
      const req = tx.objectStore('files').put({ id, blob, name, type });
      req.onerror = () => settle(reject, req.error);
    } catch (err) {
      settle(reject, err);
    }
  });
}

/** One file record, or null when there is none. Rejects with a TimeoutError after 5 s (nothing is aborted: a read changes nothing). */
async function getFileRecord(id) {
  if (!id) return null;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    try {
      const tx = db.transaction('files', 'readonly');
      timer = setTimeout(() => settle(reject, namedError('TimeoutError', 'Reading a file timed out')), FILE_READ_DEADLINE_MS);
      const req = tx.objectStore('files').get(id);
      req.onsuccess = () => settle(resolve, req.result || null);
      req.onerror = () => settle(reject, req.error);
    } catch (err) {
      settle(reject, err);
    }
  });
}

/** The Blob of a file record, or null when the record has none (or a `blob` that isn't a Blob): that is a dangling reference (v1.1.3). */
function fileBlobOf(rec) {
  return rec && rec.blob instanceof Blob ? rec.blob : null;
}

// ---------- Showing untrusted files (v1.1.3, item 10, B21) ----------
// A stored file's kind comes from its bytes and its Blob's own type (fileKind, js/untrusted.js), never from the labels the file
// came with. An <img> is given a blob: URL only for a sniffed safe image kind, as a copy typed with the sniffed type, and its own
// `error` (setStoredImage) swaps in the placeholder when the browser can't decode it; an SVG, or an image/* that isn't backed by its
// bytes, is drawn into a canvas and shown as a PNG; anything else gets a placeholder.
// A pill's href is a typed copy of the file (a safe type opens in a tab, everything else is application/octet-stream and downloads).

const PLACEHOLDER_ICON = 'img/placeholder.png';
const RASTER_SIZE = 200; // the longer side of a rasterized icon: twice the dialog's 100 px preview
const DECODE_DEADLINE_MS = 10000; // one decode or raster that doesn't settle must not hold up the others

// id -> { info: Promise<{kind, decodes}> | null, png: Promise<string | null> | null }. One promise per file id from the first request,
// so concurrent renders share the work. A failure of the bytes (a raster, a taint, a zero size) is part of the result and stays
// cached; any other failure (a file that can't be read, the deadline) drops the entry so the next request tries again. `info` resolves to
// one object per file, which setStoredImage changes when an <img> can't decode the file (`decodes: false`). Ids are never reused. It
// never holds an object URL (the list's are in `_listURLs`, the dialog's in its own set) or the Blob.
const fileInfoCache = new Map();

/**
 * Rasters run one at a time. Returns `{ result, finished }`: `result` settles with the task, or rejects with a TimeoutError at the
 * deadline, and the queue goes on to the next task then (one raster that doesn't settle must not hold up the others); `finished` resolves
 * (never rejects) when the task itself has settled, which is later than `result` after a deadline: the createImageBitmap or the off-screen
 * Image behind it goes on (v1.1.4, B36: fileRaster keeps its rejection until then, so no second raster of that file starts meanwhile).
 */
let decodeChain = Promise.resolve();
function decodeSerially(task) {
  let finish;
  const finished = new Promise((resolve) => { finish = resolve; });
  const result = decodeChain.then(() => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(namedError('TimeoutError', 'Decoding a file timed out')), DECODE_DEADLINE_MS);
    let running;
    try {
      running = Promise.resolve(task());
    } catch (err) {
      running = Promise.reject(err);
    }
    running.then(resolve, reject).finally(() => { clearTimeout(timer); finish(); });
  }));
  decodeChain = result.catch(() => {});
  return { result, finished };
}

function cacheEntryFor(id) {
  let entry = fileInfoCache.get(id);
  if (!entry) {
    entry = { info: null, png: null };
    fileInfoCache.set(id, entry);
  }
  return entry;
}

/**
 * { kind, decodes } of a stored file, from its first 32 bytes only (kind: see fileKind). `decodes` means "not known to fail": true for a
 * sniffed safe image kind (an <img> decodes its own file, and setStoredImage sets it to false when it can't), false for every other kind.
 */
function fileInfo(id, blob) {
  const entry = cacheEntryFor(id);
  if (entry.info) return entry.info;
  const p = (async () => {
    const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    const kind = fileKind(blob.type, head);
    return { kind, decodes: isSafeImageKind(kind) };
  })();
  entry.info = p;
  p.catch(() => { if (entry.info === p) entry.info = null; });
  return p;
}

/**
 * The icon-sized PNG (a data URL) of a file of kind 'svg' or 'other-image', or null when it can't be drawn. After a deadline (a
 * TimeoutError) the entry keeps that rejection until the raster it started has settled, and is dropped then, so a draw in between gets
 * the rejection and starts no second raster of the same file (B36); any other rejection drops the entry the same way.
 */
function fileRaster(id, blob, kind) {
  const entry = cacheEntryFor(id);
  if (entry.png) return entry.png;
  const { result: p, finished } = decodeSerially(() => (kind === 'svg' ? rasterizeSVG(blob) : rasterizeBitmap(blob)));
  entry.png = p;
  p.catch(() => finished.then(() => { if (entry.png === p) entry.png = null; }));
  return p;
}

/** A canvas holding the source scaled to RASTER_SIZE on its longer side (alpha kept, no background), as a PNG data URL; null on failure. */
function canvasPNG(source, w, h) {
  try {
    const scale = RASTER_SIZE / Math.max(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png'); // a tainted canvas throws a SecurityError
  } catch (err) {
    return null;
  }
}

/** An off-screen Image (never in the document) loads an object URL of an image/svg+xml copy: this code owns that URL and revokes it on load or error. */
function rasterizeSVG(blob) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([blob], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      try {
        const usable = img.naturalWidth > 0 && img.naturalHeight > 0;
        resolve(canvasPNG(img, usable ? img.naturalWidth : RASTER_SIZE, usable ? img.naturalHeight : RASTER_SIZE));
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** An image/* file whose bytes aren't a safe image: drawn from the decoded bitmap directly, with no Image and no blob URL. */
async function rasterizeBitmap(blob) {
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob);
    if (!(bitmap.width > 0 && bitmap.height > 0)) return null;
    return canvasPNG(bitmap, bitmap.width, bitmap.height);
  } catch (err) {
    return null;
  } finally {
    if (bitmap) bitmap.close();
  }
}

/** An object URL of a copy of the blob with this type, kept in `urls` (the item dialog's set, which revokes it; the list uses listObjectURL). */
function typedObjectURL(blob, type, urls) {
  const url = URL.createObjectURL(new Blob([blob], { type }));
  urls.add(url);
  return url;
}

/**
 * Give an <img> the typed blob: URL of a stored image, and swap in `fallback` if the browser can't decode it (v1.1.4, item 25: nothing
 * checks the decode first). The `error` listener is added before `src` is set. It acts only for the current draw (`isCurrent()`: the list's
 * generation, or the dialog's preview generation with the dialog open) and only while the `<img>` still has this URL; it sets
 * `info.decodes = false` on the cached info object (never a new cache entry), so every later draw of the page shows the placeholder with no
 * blob: URL, and it never revokes a URL: render() and the dialog do that, and the pill or a duplicate may share this one.
 */
function setStoredImage(img, url, info, fallback, isCurrent) {
  img.addEventListener('error', () => {
    if (img.getAttribute('src') !== url || !isCurrent()) return;
    info.decodes = false;
    img.src = fallback; // in the error's own task: a corrupt file shows the browser's broken-image picture for at most a frame
  });
  img.src = url;
}

/**
 * The `src` of an icon for a stored file, as `{ src, info }`: a typed object URL for a sniffed safe image kind that isn't known to fail (the `urlFor(type)` callback
 * makes it: the list's own map or the dialog's set; `info` is then the cached object that fileInfo resolved to, for setStoredImage), a
 * PNG for an SVG or an unbacked image/*, and the placeholder for the rest and for every failure (`info` is null for those two).
 * `isCurrent()` is asked after each await and before anything is created: when it says no (the list was drawn again, the dialog
 * closed) the answer is null and nothing was made.
 */
async function iconSourceFor(id, blob, isCurrent, urlFor) {
  const info = await fileInfo(id, blob);
  if (!isCurrent()) return null;
  if (isSafeImageKind(info.kind) && info.decodes) return { src: urlFor(info.kind), info };
  if (info.kind === 'svg' || info.kind === 'other-image') {
    const png = await fileRaster(id, blob, info.kind);
    if (!isCurrent()) return null;
    return { src: png || PLACEHOLDER_ICON, info: null };
  }
  return { src: PLACEHOLDER_ICON, info: null };
}

/**
 * Delete one file record: the only code that does. It settles on the transaction's complete, its abort, or the request's error.
 * There is no deadline unless `abortOnDeadline` is set (only the deferred-deletion processor does): then after 5 s it aborts inside
 * try/catch and rejects with a TimeoutError, since a late delete could remove a file that was referenced again meanwhile. Every
 * clean-up delete (an expired put's id, an attempt's records, Save's own records) leaves it off: it is never aborted, so it still
 * runs after a commit that is slow to finish.
 */
async function deleteFileById(id, { abortOnDeadline = false } = {}) {
  if (!id) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    let tx = null;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    try {
      tx = db.transaction('files', 'readwrite');
      tx.oncomplete = () => settle(resolve);
      tx.onabort = () => settle(reject, tx.error || namedError('AbortError', 'The transaction was aborted'));
      if (abortOnDeadline) {
        timer = setTimeout(() => {
          if (settled) return;
          try { tx.abort(); } catch (e) { /* it may already be committing */ }
          settle(reject, namedError('TimeoutError', 'Deleting a file timed out'));
        }, FILE_DELETE_DEADLINE_MS);
      }
      const req = tx.objectStore('files').delete(id);
      req.onerror = () => settle(reject, req.error);
    } catch (err) {
      settle(reject, err);
    }
  });
}

/* Converts a Blob to a dataURL (for export); dataURLToBlob, its counterpart, is in js/store.js.
 * It always ends (v1.1.4, O3): the reader's `error` rejects with the reader's own error (a NotReadableError, NotFoundError and the
 * like), its `abort` with an AbortError, and a deadline of 5 s plus 1 s for each started 10 MB of the blob (a file put's deadline,
 * filePutDeadlineMs) aborts the reader and rejects with a TimeoutError. The handlers stay property handlers (`onload`, `onerror`,
 * `onabort`): the specs' fakes of FileReader call them. */
function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    let settled = false;
    let timer = null;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      fn(value);
    };
    fr.onload = () => settle(resolve, fr.result);
    fr.onerror = () => settle(reject, fr.error || namedError('NotReadableError', 'The file could not be read'));
    fr.onabort = () => settle(reject, namedError('AbortError', 'The file read was aborted'));
    timer = setTimeout(() => {
      timer = null;
      if (settled) return;
      settle(reject, namedError('TimeoutError', 'Reading a file timed out'));
      try { fr.abort(); } catch (err) { /* it may have finished meanwhile */ }
    }, filePutDeadlineMs(blob && blob.size));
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
            const at = findTaskIndex(list, task);
            if (at >= 0 && holdsInlineData(list[at])) { ctx.inline = true; return null; } // B24 (item 7): read-only until the inline data has moved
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
          done(result) {
            if (result.ctx.inline) storeDialog('alert', inlineReadOnlyMessage());
            if (result.status !== 'written') render();
          },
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