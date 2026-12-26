// Button triggers
document.getElementById("settingsBtn").onclick = () => {
  showClassicChoice(); // reads mp.classic (never writes), so another tab's choice shows without a reload
  document.getElementById("settingsModal").showModal();
};

// A12 (v1.1.4, patched at the switch-over, v1.3.9): "When I open todo.polimorph.dev in this browser". mp.classic is '1' for "Stay on 1.1"
// and absent for "Open the new version" (roadmap §4.12, frozen). Opening Settings checks "Stay on 1.1" only for exactly '1', so any
// other stored value shows the default and stays as it is until the user chooses. A choice is written through the settings write; on a
// failed write the radios go back to what is stored. No other value is ever written, and only this block writes the key.
function showClassicChoice() {
  let stored = null;
  try { stored = localStorage.getItem('mp.classic'); } catch (e) { /* storage that can't be read shows the default */ }
  document.getElementById('classicStay').checked = stored === '1';
  document.getElementById('classicMove').checked = stored !== '1';
  showRemindersLine();
}
// v1.8.2 (A12, D26): while "Stay on 1.1" is checked and the new version has reminders set up, a line under the choice says that they stop
// updating, with a link that keeps the choice. Classic reads this one field of mp.reminders (roadmap §4.12), never writes the key and makes
// no request. A value that doesn't parse counts as off.
function showRemindersLine() {
  let enabled = false;
  try { enabled = JSON.parse(localStorage.getItem('mp.reminders'))?.enabled === true; } catch (e) { /* counts as off */ }
  document.getElementById('classicReminders').hidden = !(enabled && document.getElementById('classicStay').checked);
}
document.getElementById('classicStay').addEventListener('change', (e) => {
  if (e.target.checked && !writeSetting('mp.classic', '1')) showClassicChoice();
  else showRemindersLine();
});
document.getElementById('classicMove').addEventListener('change', (e) => {
  if (e.target.checked && !writeSetting('mp.classic', null)) showClassicChoice();
  else showRemindersLine();
});
// "Try the new version" (the header's link and the choice's own): going to the new version is choosing it, so the key is cleared first and the
// default navigation then runs (no preventDefault; the link's href reaches the new app's `?v2` load on its own). The radio is set here, not
// through a change event (one write only), so that a page restored from the back/forward cache never shows "Stay on 1.1" over an absent key.
// A failed clear shows writeSetting's alert and the navigation still runs: the new app's About shows the switch on, to turn it off there.
const chooseNewVersion = () => {
  if (writeSetting('mp.classic', null)) {
    document.getElementById('classicMove').checked = true;
    showRemindersLine();
  }
};
document.getElementById('tryNewLink').addEventListener('click', chooseNewVersion);
document.getElementById('classicTryNew').addEventListener('click', chooseNewVersion);

document.getElementById("closeSettingsBtn").onclick = () => {
  document.getElementById("settingsModal").close();
};

// B11 (v1.1.4): no Enter submits Settings, whatever the field (a text, number, radio or checkbox input, a colour input). Every button in it
// has type="button", and this listener covers the implicit submission that is left (a form with no submit button and a single field).
document.getElementById("settingsItemForm").addEventListener('submit', (e) => e.preventDefault());

// The bottom Close sits inside the settings form (v1.1.4, B1: the theme editor is a div now, so the form no longer ends early) and has
// type="button": it closes Settings as the header's cross does.
document.getElementById("closeSettingsBottomBtn").onclick = () => {
  document.getElementById("settingsModal").close();
};

document.getElementById("settingsInfo").onclick = e => {
    showReadme();
};

els.newItemBtn.addEventListener('click', () => openEditor());

els.closeDialogBtn.addEventListener('click', () => els.itemDialog.close());

els.cancelItemBtn.addEventListener('click', (e) => {
  e.preventDefault();
  // User clicked Cancel, just close without saving
  els.itemDialog.close();
  editingTask = null;
});

els.importBtn.addEventListener('click', () => {
  els.importFile.click();
});

document.getElementById('closeReadmeBtn').onclick = () => {
  document.getElementById('readmeModal').close();
};

// ---------- Import (v1.1.3, item 4; roadmap §4.4, §4.12, §4.13; B8 and B24's import half) ----------
// The order: the overwrite question, the file read, the refusal while file storage is down (a file with file data), the settle,
// the two questions (the inline question: the stored list holds files that never moved; the marker question: the file was exported
// without some icons and attachments and the stored list references files), the file puts (every id chosen and recorded before its
// put), then the commit, which checks both questions again on its fresh list (another tab may have changed it meanwhile). Anything
// that ends before the commit wrote hw.tasks (a failure, a refused or declined commit, Cancel on a question) starts clean-up deletes
// of the attempt's records, so a failed import changes nothing, in storage or on screen.
const IMPORT_INLINE_QUESTION = "Some of your tasks still hold files that couldn't be moved into storage. Importing replaces them and deletes those files for good. Export first to keep a copy. Import anyway?";
const IMPORT_MARKER_QUESTION = "This file was exported without some icons and attachments. Importing it replaces your tasks, and the icons and attachments it left out won't come back. Import anyway?";

/** A name or a type is stored only as a non-empty string; anything else (an array, an object, a number) takes the fallback (R2). */
function importString(v, fallback) {
  return typeof v === 'string' && v ? v : fallback;
}

/** Does the file store hold a record for this id? Only a resolved null means no: a rejection or an expiry fails the import. */
async function importRecordExists(id) {
  return (await getFileRecord(id)) != null;
}

els.importFile.addEventListener('change', async (e) => {
  if (!taskCanMutate()) { e.target.value = ''; return; } // before any prompt or file put
  // the prompt counts the stored list (what the import will overwrite), not this tab's copy
  if(taskEntries(readStoredTasks().list || []).length !== 0){
    if(!storeDialog('confirm', 'Importing will OVERWRITE your current tasks. This is not reversible. Continue?')) {
      e.target.value = '';
      return;
    }
  }
  const file = e.target.files?.[0];
  if (!file) return;
  const attemptIds = []; // every file id this import chose for a put, whether the put succeeded, failed or expired (recorded before it starts)
  let committing = false; // set just before the commit is called: from then on the commit's `done` owns every end (R1)
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!Array.isArray(data.tasks)) throw new Error('Invalid file.');
    const entries = data.tasks.filter(isObj); // a non-object entry is skipped, as Export skips one (R9)

    // With file storage down nothing can be stored or checked: say why and write and put nothing
    const info = importFileInfo(entries);
    if (info.hasFileData && state.filesUnavailable) {
      alertIfFilesUnavailable();
      return;
    }

    // The overwrite question may have just closed: no read of storage within the settle after a dialog (js/store.js)
    await storeSettled();
    const asked = { inline: false, marker: false };
    const first = readStoredTasks();
    if (first.kind === 'list') { // an unreadable list asks nothing: the commit refuses, as in v1.1.2
      if (listHoldsInlineData(first.list)) {
        if (!storeDialog('confirm', IMPORT_INLINE_QUESTION)) return;
        asked.inline = true;
      }
      if (info.hasMarkers && fileRefsOf(first.list).size) {
        if (!storeDialog('confirm', IMPORT_MARKER_QUESTION)) return;
        asked.marker = true;
      }
    }

    const tasks = [];
    for (const t of entries) {
      const tcopy = { ...t };
      // icon: an inline icon is stored under a new id; otherwise a string iconId stays only if it is a file id whose record exists; any
      // other iconId is deleted (an absent key stays absent, null stays null)
      if (typeof t.iconDataURL === 'string' && t.iconDataURL) {
        const blob = dataURLToBlob(t.iconDataURL);
        const id = generateFileId();
        attemptIds.push(id);
        await putFileBlob(blob, importString(t.iconName, 'icon'), importString(t.iconType, blob.type), id, filePutDeadlineMs(blob.size));
        tcopy.iconId = id;
      } else if ('iconId' in tcopy && tcopy.iconId !== null) {
        if (!(isFileId(t.iconId) && await importRecordExists(t.iconId))) delete tcopy.iconId;
      }
      // the inline fields and the export marker are never stored
      delete tcopy.iconDataURL; delete tcopy.iconName; delete tcopy.iconType; delete tcopy.iconOmitted;

      // attachments: an entry with a dataURL is stored under a new id; one with an id (and no dataURL) stays only if the id is a file id
      // whose record exists, stored as {id, name, type} and nothing else; every other entry is dropped (v2's {name, type, omitted: true}
      // has neither). A name and a type are stored only as strings (R2). A value that isn't an array is []
      const newAtt = [];
      for (const a of (Array.isArray(t.attachments) ? t.attachments : [])) {
        if (!isObj(a)) continue;
        if (typeof a.dataURL === 'string' && a.dataURL) {
          const blob = dataURLToBlob(a.dataURL);
          const id = generateFileId();
          attemptIds.push(id);
          const name = importString(a.name, 'file');
          const type = importString(a.type, blob.type);
          await putFileBlob(blob, name, type, id, filePutDeadlineMs(blob.size));
          newAtt.push({ id, name, type });
        } else if (isFileId(a.id) && await importRecordExists(a.id)) {
          // a reference is rebuilt, never kept whole: `omitted`, a `dataURL` of any type and every other field are not stored
          newAtt.push({ id: a.id, name: importString(a.name, 'file'), type: importString(a.type, '') });
        }
      }
      tcopy.attachments = newAtt;
      tcopy.id = tcopy.id || uid();
      tasks.push(tcopy);
    }

    // After the questions the import starts from the top: it re-reads the stored list, checks its seal, checks both questions again
    // on the fresh list, and writes the imported list whole through the commit, every item through the normalizer. Imported items keep
    // the stamps they carry. The commit waits out the settle after the last dialog (js/store.js) unless the file was slow enough to read.
    const commitImport = () => tasksCommit({
      name: 'import',
      revertOnFail: true, // a failed hw.tasks write changes nothing on screen: done adopts the string the commit read (storeAdoptFailedRead)
      apply(list, ctx) {
        ctx.oldRefs = fileRefsOf(list); // what the list it replaces referenced: queued in done unless the imported list keeps it (§4.8)
        // Another tab may have changed the list during the puts: a question that holds now and wasn't asked is asked by done
        if (!asked.inline && listHoldsInlineData(list)) { ctx.ask = 'inline'; return null; }
        if (!asked.marker && info.hasMarkers && ctx.oldRefs.size) { ctx.ask = 'marker'; return null; }
        return tasks.map(normalizeTaskItem);
      },
      done(result) {
        if (result.status === 'written') {
          queueFreedFiles(result.ctx.oldRefs, result.list);
          return;
        }
        if (result.status === 'noop' && result.ctx.ask) {
          const kind = result.ctx.ask;
          if (storeDialog('confirm', kind === 'inline' ? IMPORT_INLINE_QUESTION : IMPORT_MARKER_QUESTION)) {
            asked[kind] = true;
            commitImport(); // OK commits again from the top, with that question recorded as asked
          } else {
            cleanUpFiles(attemptIds); // Cancel: nothing is imported, and nothing referenced the records
          }
          return;
        }
        if (result.status === 'failed') {
          // The hw.tasks write failed. With readRaw the list is adopted and drawn as it was, the records are cleaned up, and then the
          // storage-full alert shows over it. Without readRaw (Put back's own write failed while this import waited) Put back has drawn
          // its list and shown the alert: only the clean-up is left.
          const adopted = storeAdoptFailedRead(result);
          cleanUpFiles(attemptIds);
          if (adopted) storeUI.onWriteFailed({ name: 'import' });
          return;
        }
        cleanUpFiles(attemptIds); // noop, refused, error: state.tasks was never changed
        if (result.status === 'refused') storeDialog('alert', 'Import failed: your saved tasks could not be used right now.');
      },
    });
    // The commit is the import's point of no return (v1.1.3, R1): it writes hw.tasks and then draws, and a throw after the write must
    // never delete the records the written list references. From here on this catch deletes nothing and says nothing; `done` cleans up
    // or keeps, and an error that still comes out of the commit is thrown again from a timer, so it is a page error and nothing more.
    committing = true;
    commitImport();
  } catch (err) {
    if (committing) {
      setTimeout(() => { throw err; }, 0);
      return;
    }
    // a throw before the commit (a decode, a put that failed or expired, an existence check that failed): clean up, draw the list, say why
    cleanUpFiles(attemptIds);
    storeDraw(); // a draw that throws too must not skip the alert
    storeDialog('alert', 'Import failed: ' + (err && err.message !== undefined ? err.message : String(err)));
  } finally {
    e.target.value = '';
  }
});

// Checkbox triggers
document.getElementById("particlesToggle").onchange = e => {
  // the write comes first (v1.1.4, item 10): when it fails the checkbox goes back and nothing else changes
  if (!writeSetting('hw.particles', e.target.checked ? '1' : '0')) { e.target.checked = state.particles; return; }
  state.particles = e.target.checked;
  // hide/show particle count input
  let clst = document.getElementById("particleOpts").classList;
  let chclst = document.getElementById("particleToggleField").classList;
  let spacer = document.getElementById("particleSpacer").classList;
  if(state.particles){
    if(clst.contains("hidden"))clst.remove("hidden");
    if(chclst.contains("span-2"))chclst.remove("span-2");
    if(spacer.contains("hidden"))spacer.remove("hidden");
  }
  else {
    if(!clst.contains("hidden"))clst.add("hidden");
    if(!chclst.contains("span-2"))chclst.add("span-2");
    if(!spacer.contains("hidden"))spacer.add("hidden");
  }

  toggleParticles(state.particles);
};

// Nothing is saved when the page closes or the tab is hidden (v1.1.2): hw.tasks is written only by a mutation, through the
// commit in js/store.js. Showing the tab again compares what it holds with what is stored (storeResync: a write that no storage
// event brought is taken in by the seal check, and writes nothing unless it leads to the Put back question) and repaints the
// list (render() only reads). So does a page restored from the back-forward cache.
document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
        storeResync();
        console.log("Calling render()...");
        render();
    }
});
window.addEventListener("pageshow", (e) => {
    if (e.persisted) storeResync();
});

// Another tab wrote (a storage event). Classic acts only on the keys it owns:
//   hw.tasks, hw.tasksSeal  record the event (storeNoteEvent), then the seal check and adoption of the stored list (storeSync in
//                           js/store.js), which holds adoption back while the item dialog has unsaved input or a card is being dragged;
//                           a hw.tasksSealBroken event is passed on to nothing: the tab takes the marker at the load and in a consistent look;
//   the two theme keys      refresh the custom themes and the tiles, apply the stored active theme (never writes);
//   key === null            another tab cleared all of storage: both of the above.
// Every other key is ignored (the settings keys are applied on the next load, as before).
window.addEventListener('storage', (e) => {
  if (e.storageArea && e.storageArea !== localStorage) return;
  if (e.key === null || e.key === 'hw.tasks' || e.key === 'hw.tasksSeal') {
    storeNoteEvent(e); // record what the event says first (B29): before storeSync's early returns and before the load has finished
    storeSync();
  }
  if (e.key === null || e.key === THEME_STORAGE_KEY || e.key === ACTIVE_THEME_KEY) refreshThemesFromStorage();
});
