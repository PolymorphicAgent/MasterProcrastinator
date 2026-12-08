// Button triggers
document.getElementById("settingsBtn").onclick = () => {
  document.getElementById("settingsModal").showModal();
};

document.getElementById("closeSettingsBtn").onclick = () => {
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
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!Array.isArray(data.tasks)) throw new Error('Invalid file.');

    const tasks = [];
    for (const t of data.tasks) {
      const tcopy = { ...t };
      // handle icon inlined
      if (t.iconDataURL) {
        const blob = dataURLToBlob(t.iconDataURL);
        const id = generateFileId();
        await putFileBlob(blob, t.iconName || 'icon', t.iconType || blob.type, id, filePutDeadlineMs(blob.size));
        tcopy.iconId = id;
      }
      delete tcopy.iconDataURL; delete tcopy.iconName; delete tcopy.iconType;

      const newAtt = [];
      for (const a of t.attachments || []) {
        if (a.dataURL) {
          const blob = dataURLToBlob(a.dataURL);
          const id = generateFileId();
          await putFileBlob(blob, a.name || 'file', a.type || blob.type, id, filePutDeadlineMs(blob.size));
          newAtt.push({ id, name: a.name || 'file', type: a.type || blob.type });
        } else if (a.id) {
          newAtt.push(a);
        }
      }
      tcopy.attachments = newAtt;
      tcopy.id = tcopy.id || uid();
      tasks.push(tcopy);
    }

    // After the prompt the import starts from the top: it re-reads the stored list, checks its seal and writes the imported
    // list whole through the commit, every item through the normalizer. Imported items keep the stamps they carry. The commit
    // waits out the settle after the prompt (js/store.js) unless the file was slow enough to read.
    tasksCommit({
      name: 'import',
      apply(list, ctx) {
        ctx.oldRefs = fileRefsOf(list); // what the list it replaces referenced: queued in done unless the imported list keeps it (§4.8)
        return tasks.map(normalizeTaskItem);
      },
      done(result) {
        if (result.status === 'written') queueFreedFiles(result.ctx.oldRefs, result.list);
        if (result.status === 'refused') storeDialog('alert', 'Import failed: your saved tasks could not be used right now.');
      },
    });
  } catch (err) {
    storeDialog('alert', 'Import failed: ' + err.message);
  } finally {
    e.target.value = '';
  }
});

// Checkbox triggers
document.getElementById("autosaveAttachmentsToggle").onchange = e => {
  state.autosaveAttachments = e.target.checked;
  writeSetting('hw.autosaveAttachments', state.autosaveAttachments ? '1' : '0');
};
document.getElementById("particlesToggle").onchange = e => {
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
  writeSetting('hw.particles', state.particles ? '1' : '0');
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
//   hw.tasks, hw.tasksSeal  the seal check, then adopt the stored list (storeSync in js/store.js), which holds adoption back
//                           while the item dialog has unsaved input or a card is being dragged;
//   the two theme keys      refresh the custom themes and the tiles, apply the stored active theme (never writes);
//   key === null            another tab cleared all of storage: both of the above.
// Every other key is ignored (the settings keys are applied on the next load, as before).
window.addEventListener('storage', (e) => {
  if (e.storageArea && e.storageArea !== localStorage) return;
  if (e.key === null || e.key === 'hw.tasks' || e.key === 'hw.tasksSeal') storeSync();
  if (e.key === null || e.key === THEME_STORAGE_KEY || e.key === ACTIVE_THEME_KEY) refreshThemesFromStorage();
});
