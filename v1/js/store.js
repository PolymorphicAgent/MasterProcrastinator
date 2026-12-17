// Classic's storage layer (v1.1.2, roadmap §4.1 and §4.4, brief items 1, 2, 6, 7 and 13).
//
// The one place that writes hw.tasks, and the rules that go with it:
//   - the SEAL (hw.tasksSeal): "<length>:<8 hex>" of the exact hw.tasks string, 32-bit FNV-1a over its UTF-16 code units
//     (frozen, tests/fixtures/seal-vectors.json). A writer writes the new seal first, then the list.
//   - the COMMIT (tasksCommit): re-read hw.tasks, refuse if it is unreadable, check the seal, apply the mutation as a patch
//     to the freshly read list, write seal then list. Once the seal matches, read, patch and write are one synchronous
//     step: nothing here awaits, confirms or alerts between the read and the write. A mismatch queues the mutation, a
//     250 ms timer re-reads, and only then is the mismatch declared (a prompt, the "Put back" question, or on load a
//     marker).
//   - the PUT BACK QUESTION (storeRespond, storePutBackAnswer): a dialog of the page (#putBackDialog), never a browser confirm(),
//     which Chrome answers by itself in a background tab. While it is open nothing is written; the answer acts on a fresh read
//     taken in the button's click handler, and a list that another 1.1 tab wrote meanwhile is adopted, not overwritten.
//   - the SETTLE (storeDialog, SETTLE_MS): every browser dialog (confirm, alert, prompt) of the page goes through
//     storeDialog, which records when it closed. No commit reads storage within 250 ms of that moment: it waits in the queue
//     (the busy state shows) and runs when the 250 ms have passed. Chromium and WebKit hand the page another tab's write that
//     landed while a dialog was open only after the dialog's task (WebKit, tens of milliseconds after it), so an earlier read
//     matches its stale seal and the commit would overwrite that write with no warning.
//   - the NORMALIZER and the patch helpers: only the items a mutation writes are touched; every other item is written
//     back value for value as read.
// It also holds the pure cores that the page code and the unit tests share: buildRawExport (item 6) and the custom-theme
// read-modify-write (item 7).
//
// v1.1.3 adds the file side of the same discipline (the section "Files: ids, causes and the deferred-deletion queue"): file ids
// (isFileId, generateFileId), dataURLToBlob, the cause classifier, listKeyCommit (the read-modify-write of a list key, used for
// mp.pendingDeletes), the queue's pure parts (what is due, what to drop, the later-entry rule, the removal) and storeSettled.
//
// This file touches no DOM at top level, and everything the page must provide (confirm, alert and prompt, the render, the
// busy class, the notices, the Put back question, "is the dialog or a drag holding adoption back") goes through storeUI, which the page replaces
// and the unit tests stub; the defaults of the three dialogs call the browser's. Nothing in js/ calls confirm, alert or
// prompt but through storeDialog (a unit test greps for it). Bindings that tests need are function declarations
// (a script's top-level const and let are not properties of a vm context).
//
// Loaded after globals.js (it reads `state`) and before utils.js.

const TASKS_KEY = 'hw.tasks';
const TASKS_SEAL_KEY = 'hw.tasksSeal';
const TASKS_SEAL_BROKEN_KEY = 'hw.tasksSealBroken';
const CUSTOM_THEMES_KEY = 'hw.mp_custom_themes_v1';
const SEAL_REREAD_MS = 250;
// After a dialog has closed, no commit reads storage for this long (the settle). The same as the re-read delay: a write that
// another tab made while the dialog was open reached the page about 15 ms after it in WebKit, and 200 ms kept it every time.
const SETTLE_MS = 250;

// The particle settings (v1.1.4, B14; roadmap §4.5 and §4.12, frozen): hw.particlesCount and hw.particlesMax are decimal integer strings
// from 0 to 1,000,000, and both are capped at 1,000,000. `particleSettingsOf(rawCount, rawMax)` is the one function that reads them,
// for the load; it takes the two raw stored values (a string, or null for an absent key) and writes nothing.
const PARTICLE_CAP = 1000000;
const PARTICLE_DEFAULT_COUNT = 5000;
const PARTICLE_DEFAULT_MAX = 10000;

/**
 * The particle count and Max as the stored strings give them, the way the new app seeds them (§4.5): the count is the stored
 * `hw.particlesCount` if it is a decimal integer string (`/^[0-9]+$/`: '0' counts, '-5', '2.7', '12abc' and '' don't), else 5,000;
 * Max is the stored `hw.particlesMax` if it is one, else the larger of 10,000 and the count; both are capped at 1,000,000, and the
 * count is clamped to Max. Returns { count, max }.
 */
function particleSettingsOf(rawCount, rawMax) {
  const isWhole = (v) => typeof v === 'string' && /^[0-9]+$/.test(v);
  const count = isWhole(rawCount) ? Math.min(Number(rawCount), PARTICLE_CAP) : PARTICLE_DEFAULT_COUNT;
  const max = isWhole(rawMax) ? Math.min(Number(rawMax), PARTICLE_CAP) : Math.min(Math.max(PARTICLE_DEFAULT_MAX, count), PARTICLE_CAP);
  return { count: Math.min(count, max), max };
}

// The deferred-deletion queue and the key v2 protects (roadmap §4.8, frozen). Classic only reads mp.protectedFiles.
const PENDING_DELETES_KEY = 'mp.pendingDeletes';
const PROTECTED_FILES_KEY = 'mp.protectedFiles';
const FILE_DELETE_DELAY_MS = 24 * 60 * 60 * 1000;
// The deadline of a file put (the move's: Save and import add 1 s for each started 10 MB, filePutDeadlineMs), and of a file read
// or a due delete.
const FILE_PUT_DEADLINE_MS = 5000;
const FILE_PUT_STEP_BYTES = 10 * 1024 * 1024;
const FILE_READ_DEADLINE_MS = 5000;
const FILE_DELETE_DEADLINE_MS = 5000;

const STORE_PUT_BACK_QUESTION = 'Another tab running an older version just replaced your tasks. Put back the tasks shown here?';

// What the page provides. The defaults let a page without a hook work; app.js and the tests replace members.
const storeUI = {
  // the browser's dialogs; reached only through storeDialog()
  confirm: (message) => globalThis.confirm(message),
  alert: (message) => globalThis.alert(message),
  prompt: (message, value) => (value === undefined ? globalThis.prompt(message) : globalThis.prompt(message, value)),
  // draw the list from state.tasks
  render() { if (typeof render === 'function') render(); },
  // the busy state while a mutation waits in the queue
  setBusy(on) {
    if (typeof document !== 'undefined' && document.body) document.body.classList.toggle('busy', !!on);
  },
  // open the Put back question (the page's own dialog; its two buttons call storePutBackAnswer(true) and (false)), and close it
  putBackOpen(message) {},
  putBackClose() {},
  // true while the item dialog has unsaved input: an adopted list is not taken over (state.tasks stays as it is) and the Put
  // back question waits, until storeFlush() is called when the dialog has closed
  adoptBlocked() { return false; },
  // true while a card is being dragged: an adopted list updates state.tasks but its render() is deferred, and the Put back
  // question waits, until storeFlush() is called at dragend
  dragging() { return false; },
  // the stored list can't be read (also called again when a live read finds it unreadable)
  onUnreadable() {},
  // the stored list is readable again after the tab had entered the unreadable state live
  onReadable() {},
  // on load: the seal didn't match, the marker is written and the list resealed
  onSealBroken() {},
  // a hw.tasks write threw (the old seal is back); the change stays on screen and in memory (item 10)
  onWriteFailed(spec) {},
};

// ---------- The seal (frozen: roadmap §4.1 item 2, §4.12) ----------

function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** "<length>:<8 lowercase hex>" of a string: the JavaScript length, and the FNV-1a hash of its UTF-16 code units. */
function sealOf(str) {
  return str.length + ':' + fnv1a32(str).toString(16).padStart(8, '0');
}

// ---------- Reading ----------

function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isPlainObject(v) { return isObj(v); }

/**
 * What a stored list string is. Unreadable (brief, Words): present, not '', and not JSON.parse-able to an array. Absent
 * and '' both mean an empty list.
 * @returns {{kind: 'absent'|'empty'|'list'|'unreadable', list: any[]|null, error?: any}}
 */
function parseStoredList(raw) {
  if (raw === null || raw === undefined) return { kind: 'absent', list: [] };
  if (raw === '') return { kind: 'empty', list: [] };
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return { kind: 'unreadable', list: null, error };
  }
  if (!Array.isArray(value)) return { kind: 'unreadable', list: null };
  return { kind: 'list', list: value };
}

/** hw.tasks as stored: { raw, kind, list } (list is the whole parsed array, non-object entries included). */
function readStoredTasks() {
  const raw = localStorage.getItem(TASKS_KEY);
  return { raw, ...parseStoredList(raw) };
}

/** The entries that are tasks. Others (a null, a number) stay in storage, are not shown and not counted. */
function taskEntries(list) {
  return list.filter(isObj);
}

/**
 * 'none' (no list to check: absent, '' or unreadable), 'ok', 'missing' (no seal) or 'mismatch'.
 * A seal left over without hw.tasks is ignored.
 */
function sealStatus(read) {
  if (read.kind !== 'list') return 'none';
  const seal = localStorage.getItem(TASKS_SEAL_KEY);
  if (seal === null) return 'missing';
  return seal === sealOf(read.raw) ? 'ok' : 'mismatch';
}

/** Every file id that a list references: the icons and the attachments of its object entries. */
function fileRefsOf(list) {
  const refs = new Set();
  for (const t of list) {
    if (!isObj(t)) continue;
    if (typeof t.iconId === 'string' && t.iconId) refs.add(t.iconId);
    if (Array.isArray(t.attachments)) {
      for (const a of t.attachments) if (isObj(a) && typeof a.id === 'string' && a.id) refs.add(a.id);
    }
  }
  return refs;
}

// ---------- Patches and the normalizer (brief item 1, "Decided: patches") ----------

function newTaskId() { return uid(); }

/** Set an own data property by definition, so a key named __proto__ never changes the prototype. */
function defineData(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

/**
 * The attachments of an item as a write leaves them. An entry that holds a dataURL is kept exactly as it is (§4.4: inline
 * data is never stripped); an entry with an id and no dataURL becomes {id, name, type} (§4.2's frozen shape); an entry with
 * neither is dropped, as classic always did. A non-object entry (a null, a number) is kept as it is.
 */
function normalizeAttachments(attachments) {
  const out = [];
  for (const a of attachments) {
    if (!isObj(a)) out.push(a);
    else if (a.dataURL) out.push(a);
    else if (a.id) out.push({ id: a.id, name: a.name, type: a.type });
  }
  return out;
}

/**
 * The item normalizer. It runs on each item a mutation writes, and only on those. It never touches iconDataURL, and it
 * leaves a missing or non-array `attachments` as it is (a mutation that changes attachments sets an array first).
 * Returns a new object; the argument is not changed.
 */
function normalizeTaskItem(item) {
  if (!isObj(item)) return item;
  const out = { ...item };
  if (Array.isArray(out.attachments)) defineData(out, 'attachments', normalizeAttachments(out.attachments));
  return out;
}

/**
 * Apply a patch to one item and return the new item (the argument is not changed).
 *   patch   fields to set; opts.remove  fields to delete;  opts.stamp  set updatedAt (a content change): true means now, a
 *   number is that time (so that updatedAt and completedAt of one change are the same instant).
 * A task without a string id gets a fresh t_ id in the same patch, stamped only when opts.stamp says it is a content
 * change. Items are copied with spread and set by definition, never with Object.assign.
 */
function patchTaskItem(item, patch = {}, opts = {}) {
  const out = { ...item };
  for (const key of Object.keys(patch)) defineData(out, key, patch[key]);
  for (const key of opts.remove || []) delete out[key];
  if (typeof out.id !== 'string') defineData(out, 'id', newTaskId());
  if (opts.stamp) defineData(out, 'updatedAt', typeof opts.stamp === 'number' ? opts.stamp : Date.now());
  return normalizeTaskItem(out);
}

/** The same item with an id (for a reorder: it gives an id to an id-less item, and stamps nothing). */
function withTaskId(item) {
  if (typeof item.id === 'string') return item;
  const out = { ...item };
  defineData(out, 'id', newTaskId());
  return out;
}

/**
 * Where `target` is in a freshly read list, or -1. `target` is a task id (string) or the task object this tab holds: a task
 * with a string id is found by id; one without (hand edits and odd imports make them) by deep equality (JSON.stringify of
 * the parsed objects) with the copy this tab last read. Non-object entries never match.
 */
function findTaskIndex(list, target) {
  if (typeof target === 'string') return list.findIndex(e => isObj(e) && e.id === target);
  if (!isObj(target)) return -1;
  if (typeof target.id === 'string') return list.findIndex(e => isObj(e) && e.id === target.id);
  const text = JSON.stringify(target);
  return list.findIndex(e => isObj(e) && JSON.stringify(e) === text);
}

/**
 * Move one task in a freshly read list (a drop, brief item 12). `before` are the tasks after the drop place in the target
 * list, nearest first; `after` the ones before it, nearest first. The task goes before the first of `before` that the list
 * still has, else (when `before` is empty) after the first of `after` that it has, else to the end. A task that is gone
 * does nothing. Returns the index it was moved to, or -1.
 */
function moveTaskInList(list, target, { before = [], after = [] } = {}) {
  const from = findTaskIndex(list, target);
  if (from < 0) return -1;
  const [moved] = list.splice(from, 1);
  let to = list.length;
  if (before.length) {
    for (const ref of before) {
      const i = findTaskIndex(list, ref);
      if (i >= 0) { to = i; break; }
    }
  } else {
    for (const ref of after) {
      const i = findTaskIndex(list, ref);
      if (i >= 0) { to = i + 1; break; }
    }
  }
  list.splice(to, 0, moved);
  return to;
}

// ---------- Writing ----------

function restoreSeal(old) {
  try {
    if (old === null) localStorage.removeItem(TASKS_SEAL_KEY);
    else localStorage.setItem(TASKS_SEAL_KEY, old);
  } catch (e) {
    try { localStorage.removeItem(TASKS_SEAL_KEY); } catch (e2) { /* a missing seal is written later */ }
  }
}

/**
 * Write a hw.tasks string: its seal first, then the list. If either write throws, the old seal is put back (setItem(old)
 * if there was one, else removeItem; if that setItem throws too, removeItem) and nothing is thrown or logged.
 */
function storeWriteTasks(newRaw) {
  let old = null;
  try { old = localStorage.getItem(TASKS_SEAL_KEY); } catch (e) { /* treated as no seal */ }
  try {
    localStorage.setItem(TASKS_SEAL_KEY, sealOf(newRaw));
  } catch (e) {
    restoreSeal(old);
    return false;
  }
  try {
    localStorage.setItem(TASKS_KEY, newRaw);
  } catch (e) {
    restoreSeal(old);
    return false;
  }
  storeSeen.last = { raw: newRaw, verdict: '11' };
  storeSeen.prevSeal = null;
  return true;
}

/** Write only the seal of a string (a reseal; no hw.tasks write). */
function storeWriteSealOnly(raw) {
  try {
    localStorage.setItem(TASKS_SEAL_KEY, sealOf(raw));
    storeSeen.prevSeal = null;
    return true;
  } catch (e) {
    return false;
  }
}

// ---------- Dialogs and the settle ----------

// performance.now() when the last dialog of the page closed; null before the first one.
let storeDialogClosedAt = null;

/**
 * Show a browser dialog and return its answer. `kind` is 'confirm', 'alert' or 'prompt' (a prompt's `value` is its default
 * text). The moment the dialog closed is recorded, also when it throws, because the commit rules depend on it (the settle):
 * every dialog of classic goes through here.
 */
function storeDialog(kind, message, value) {
  try {
    return storeUI[kind](message, value);
  } finally {
    storeDialogClosedAt = performance.now();
  }
}

/** The milliseconds still to wait before a commit may read storage: 0 when no dialog closed within the last SETTLE_MS. */
function storeSettleLeft() {
  if (storeDialogClosedAt === null) return 0;
  return Math.max(0, SETTLE_MS - (performance.now() - storeDialogClosedAt));
}

/**
 * A promise that resolves when storeSettleLeft() is 0: at once when no dialog closed within SETTLE_MS, and otherwise by a timer.
 * When the timer fires it asks again and waits again while a dialog that closed meanwhile still holds the settle (a timer that is
 * due during a dialog fires in the task right after the dialog closed, which is exactly the stale read the settle forbids). The
 * deferred-deletion processor awaits it before it reads storage (item 3).
 */
function storeSettled() {
  return new Promise((resolve) => {
    const check = () => {
      const left = storeSettleLeft();
      if (left <= 0) resolve();
      else setTimeout(check, Math.ceil(left));
    };
    check();
  });
}

// ---------- The commit ----------

// The exact hw.tasks string this tab last read with a matching seal, or last wrote itself: { raw } or null.
let storeLastSealed = null;
// Mutations that wait behind a mismatch (or behind each other), in order.
const storeQueue = [];
// A mismatch is being re-read and decided (or its prompt waits for a dialog or a drag).
let storeDeciding = false;
let storeWaitingBlocked = false;
// An adopted list that state.tasks doesn't hold yet because the item dialog holds it back.
let storeDeferred = false;
// state.tasks holds an adopted list that is not drawn yet because a drag is in progress.
let storeRenderDeferred = false;
// The timer that drains the queue once the settle is over (null when none is set).
let storeSettleTimer = null;
// What the Put back question is about, from the moment this tab confirms a mismatch until it is answered or another 1.1 tab has
// resolved it: { raw, at } (the stored hw.tasks string it found, or null or '' for an absent or empty list, and Date.now() when this
// decision first confirmed the mismatch, which every re-ask keeps), or null. v1.1.4 (B29) took `marker` and `resealed` out: what a
// tab knows about the strings it has met is in storeSeen.
let storeAsked = null;
// The Put back question is on screen (storeAsked is set; nothing is written until a button is clicked).
let storeQuestionOpen = false;
// The answer the user clicked while the fresh read matched nothing this tab had received: { putBack }, held until the re-check
// (a 1.1 tab's answer and edit may still be on their way as events), or null. storeDeciding stays true meanwhile.
let storeHeld = null;

// ---------- What this tab has been told about hw.tasks (v1.1.4, B29; memory only, never stored) ----------
//
// The rule that tells another 1.1 tab's write from the old tab's does not depend on when this tab looks: it classifies the `storage`
// events by their own key and newValue, in the order they arrive (storeNoteEvent, called by the page's listener before storeSync).
// A seal event followed by a list event whose seal it is (a pair) is a 1.1 write ('11'); any other list event is the old tab's (or a
// hand edit's) string: 'foreign', and its seal is kept for the page's life, never the string (a list can be 5 MB). The load's own
// reads and the 1.1 writes of this tab keep the rest straight.
//   prevSeal  the newValue of the last received event when that event was for hw.tasksSeal, else null
//   last      { raw, verdict } of the newest hw.tasks value received by an event or written by this tab, or null; verdict is '11',
//             'same' (this tab's own list or an answered string), 'foreign' or 'unknown'
//   foreign   a Set of the seals of the foreign strings: the newest FOREIGN_MAX by last sight (a seal seen again moves to the newest end)
//   marker    hw.tasksSealBroken as this tab saw it at the load or at its last consistent look (undefined after a clear())
//   answered  the newest string received as '11' while a decision runs and not yet taken by the question (storeTakeAnswered)
const FOREIGN_MAX = 100;
const storeSeen = { prevSeal: null, last: null, foreign: new Set(), marker: undefined, answered: null };

function storeBusyUpdate() {
  storeUI.setBusy(storeQueue.length > 0);
}

function storeAdoptList(raw, list) {
  storeLastSealed = { raw };
  if (storeUI.adoptBlocked()) {
    storeDeferred = true;
    return false;
  }
  storeDeferred = false;
  state.tasks = taskEntries(list);
  storeDrawAdopted();
  return true;
}

/**
 * Draw the page (`storeUI.render`) so that a draw error never skips what follows it: a commit's `done`, the drain of the queue, the
 * busy state, the notices, the end of a seal decision. Like storeApply with `apply`, it catches the error and throws it again from a
 * timer: a bug is still a page error (the console guard fails on it), and the storage layer goes on (v1.1.3, R1). Every draw in
 * this file goes through it.
 */
function storeDraw() {
  try {
    storeUI.render();
  } catch (error) {
    setTimeout(() => { throw error; }, 0);
  }
}

/** Draw an adopted list, unless a drag is in progress: then dragend draws it once (storeFlush). */
function storeDrawAdopted() {
  if (storeUI.dragging()) {
    storeRenderDeferred = true;
    return;
  }
  storeRenderDeferred = false;
  storeDraw();
}

/** Adopt a read that matches (or is accepted): the list is the stored one, an absent or empty key is []. */
function storeAdopt(read) {
  if (read.kind === 'list' && sealStatus(read) === 'ok') storeTakeMarker(); // an adoption is a consistent look
  return storeAdoptList(read.kind === 'list' ? read.raw : '[]', read.list);
}

/**
 * A `revertOnFail` commit's 'failed' result with `readRaw`: adopt the string it read as storeAdopt adopts a read (the stored list
 * is what it was, and the list on screen is drawn from it). storeLastSealed is { raw: readRaw } when that read was a list and
 * { raw: '[]' } when hw.tasks was absent or ''; state.tasks comes from a fresh parse, since `apply` may have changed the parsed
 * list in place. Returns false when the result isn't one of these (a failure with no readRaw, Put back's own).
 */
function storeAdoptFailedRead(result) {
  if (!result || result.status !== 'failed' || result.readRaw === undefined) return false;
  const raw = result.readWasList ? result.readRaw : '[]';
  storeAdoptList(raw, parseStoredList(raw).list || []);
  return true;
}

function storeEnterUnreadable() {
  const wasUnreadable = state.unreadable;
  state.unreadable = true;
  // queued mutations are dropped with the notice
  const dropped = storeQueue.splice(0);
  for (const spec of dropped) if (spec.done) spec.done({ status: 'refused', reason: 'unreadable', ctx: {} });
  storeBusyUpdate();
  if (!wasUnreadable) storeUI.onUnreadable();
}

function storeGate(spec) {
  if (state.unreadable) return 'unreadable';
  if (!state.loaded && !spec.loadOnly) return 'not-loaded';
  return null;
}

/**
 * Hand the result to the spec's `done`, which must never throw out of here: a throw inside storePutBackAnswer's loop would skip
 * storeFinishDecision() and leave every later commit queued until a reload, and one inside the queue's drain would stop the drain.
 * Like storeApply with `apply`, it catches the throw and throws it again from a timer: a bug is still a page error (the console
 * guard fails on it), and the queue and the decision go on (v1.1.3, item 4).
 */
function storeFinish(spec, result) {
  if (spec.done) {
    try {
      spec.done(result);
    } catch (error) {
      setTimeout(() => { throw error; }, 0);
    }
  }
  return result;
}

/**
 * Run one mutation on the freshly read list and write it.
 *   spec.apply(list, ctx)   patches `list` (a fresh parse, so it may be changed in place) and returns the list to write, or
 *                           nothing when there is nothing to write. `ctx` is for the mutation's own notes (a missing
 *                           target, the removed item); the result carries it.
 *   spec.done(result)       called once with the outcome, in the same step when the commit ran at once.
 *   spec.loadOnly           the load's own commit (the inline move): skips only the "not loaded yet" refusal.
 *   spec.name               a label for debugging.
 * Returns the result at once: { status, reason?, ctx, list? } where status is 'written', 'noop', 'refused' (reason
 * 'not-loaded' or 'unreadable'), 'failed' (a write threw), or 'queued' (the final result goes to spec.done later).
 * Nothing is thrown out of it for a storage problem, and nothing is logged.
 */
function tasksCommit(spec) {
  const why = storeGate(spec);
  if (why) return storeFinish(spec, { status: 'refused', reason: why, ctx: {} });
  if (storeQueue.length || storeDeciding || storeSettleLeft() > 0) {
    storeQueue.push(spec);
    storeBusyUpdate();
    storeSettleWait();
    return { status: 'queued', ctx: {} };
  }
  return storeAttempt(spec);
}

function storeAttempt(spec) {
  const read = readStoredTasks();
  if (read.kind === 'unreadable') {
    storeEnterUnreadable();
    return storeFinish(spec, { status: 'refused', reason: 'unreadable', ctx: {} });
  }
  storeNoteRead(read);
  const seal = sealStatus(read);
  if (seal === 'missing' && storeLastSealed && storeLastSealed.raw === read.raw) {
    // The stored list is the one this tab holds and only its seal is gone (a failed write removed it): nothing was replaced.
    // The commit writes the seal with the list (a missing seal is simply written later).
  } else if (seal === 'missing' || seal === 'mismatch') {
    storeQueue.unshift(spec);
    storeBusyUpdate();
    storeStartDecision();
    return { status: 'queued', ctx: {} };
  }
  return storeApply(spec, read);
}

function storeApply(spec, read) {
  const ctx = {};
  const list = read.list;
  let out;
  try {
    out = spec.apply(list, ctx);
  } catch (error) {
    storeFinish(spec, { status: 'error', ctx, error });
    setTimeout(() => { throw error; }, 0); // a bug in a mutation is surfaced, not swallowed
    return { status: 'error', ctx, error };
  }
  if (!out) return storeFinish(spec, { status: 'noop', ctx });
  const newRaw = JSON.stringify(out);
  if (read.kind === 'list' && newRaw === read.raw) return storeFinish(spec, { status: 'noop', ctx });
  if (!storeWriteTasks(newRaw)) {
    if (spec.revertOnFail) {
      // v1.1.3, item 4 (the import and the load's inline move): nothing changes on screen, state.tasks isn't set, nothing is drawn
      // and the storage-full alert isn't shown here. The read, `apply` and the write ran in one synchronous step, so after the failed
      // write storage holds exactly the string that was read (its seal is the old one, or none when putting it back failed: the
      // "missing" rule accepts that since storeLastSealed will equal the string). The result carries that string and whether it was
      // a list, and the spec's `done` adopts it (storeAdoptFailedRead). storeLastSealed is not the target: when another tab's
      // sealed write hasn't been handled yet it is older than what storage holds.
      return storeFinish(spec, { status: 'failed', ctx, readRaw: read.raw, readWasList: read.kind === 'list' });
    }
    // The change stays on screen and in memory (Export includes it); the next mutation re-reads storage (item 10).
    state.tasks = taskEntries(JSON.parse(newRaw));
    storeDraw();
    storeUI.onWriteFailed(spec);
    return storeFinish(spec, { status: 'failed', ctx });
  }
  const written = JSON.parse(newRaw);
  storeLastSealed = { raw: newRaw };
  storeDeferred = false;
  storeRenderDeferred = false;
  state.tasks = taskEntries(written);
  storeDraw();
  return storeFinish(spec, { status: 'written', ctx, list: written });
}

/** If a dialog closed less than SETTLE_MS ago, make sure a timer drains the queue when the settle is over. */
function storeSettleWait() {
  const left = storeSettleLeft();
  if (left <= 0 || storeSettleTimer !== null || storeDeciding) return;
  storeSettleTimer = setTimeout(() => {
    storeSettleTimer = null;
    storeDrain();
  }, Math.ceil(left));
}

function storeDrain() {
  while (storeQueue.length && !storeDeciding) {
    // a commit that is due while a dialog's settle runs (a `done` that showed a dialog, the answer of the Put back question)
    // waits for it as well
    if (storeSettleLeft() > 0) {
      storeSettleWait();
      break;
    }
    const spec = storeQueue.shift();
    const why = storeGate(spec);
    if (why) {
      storeFinish(spec, { status: 'refused', reason: why, ctx: {} });
      continue;
    }
    storeAttempt(spec);
  }
  storeBusyUpdate();
}

function storeFinishDecision() {
  // The newest string heard when a decision ends starts no later decision (storeAheadOfForeign; PB-1b-2).
  storeSeen.settled = storeSeen.last;
  storeDisarm();
  storeDeciding = false;
  storeWaitingBlocked = false;
  storeAsked = null;
  storeQuestionOpen = false;
  storeHeld = null;
  storeSeen.answered = null;
  storeDrain();
}

// ---------- The decision timer (v1.1.4, B29) ----------
//
// Every wait of a decision (its first 250 ms, a re-check of storeDecide, of the open question, of a held answer) is armed through
// storeArm, which bumps a generation counter; its callback does nothing when the counter has moved since. Finishing a decision,
// closing the question, answering it and every check of the open question move the counter, so a stale callback does nothing and
// no timer is ever cleared (this file calls no clearTimeout).

let storeTimerGen = 0;

function storeArm(fn, ms) {
  const gen = ++storeTimerGen;
  setTimeout(() => { if (gen === storeTimerGen) fn(); }, ms);
}

function storeDisarm() {
  storeTimerGen++;
}

/**
 * Run one step of a decision so that it always ends: an error writes nothing, closes the question if it is on screen, ends the
 * decision (storeFinishDecision) if it is still open, and is thrown again from a timer, as storeFinish does with a `done` (a bug is
 * still a page error, and the queue is not left waiting for ever). v1.1.3's R1 sends every draw through storeDraw, so a draw error
 * never reaches this catch; it covers every other error, the notice's above all.
 */
function storeGuarded(run) {
  try {
    run();
  } catch (error) {
    try { storeAbortDecision(); } catch (inner) { /* the first error is the one that is reported */ }
    setTimeout(() => { throw error; }, 0);
  }
}

function storeAbortDecision() {
  const open = storeQuestionOpen;
  storeQuestionOpen = false;
  try {
    if (open) storeUI.putBackClose();
  } finally {
    if (storeDeciding) storeFinishDecision();
  }
}

// ---------- Recording: what the events say (v1.1.4, B29) ----------

function storeTakeMarker() {
  storeSeen.marker = storeMarker();
}

/** Is this string the one Put back would write: the tab's last sealed list, or a string received as '11' since the decision began? */
function storeKnownRaw(raw) {
  return (storeLastSealed !== null && storeLastSealed.raw === raw) || (storeSeen.answered !== null && storeSeen.answered === raw);
}

/** A seal joins the foreign ones, or moves to their newest end; the oldest are dropped past FOREIGN_MAX. */
function storeAddForeign(seal) {
  storeSeen.foreign.delete(seal);
  storeSeen.foreign.add(seal);
  if (storeSeen.foreign.size > FOREIGN_MAX) storeSeen.foreign.delete(storeSeen.foreign.values().next().value);
}

/**
 * Record one `storage` event for hw.tasks, hw.tasksSeal or a null key (clear()); the page's listener calls it first, before
 * storeSync's early returns (before `state.loaded` is checked, while a decision runs, while a question waits or is open). It reads no
 * storage. A marker event is not recorded: a tab that missed the old tab's write and then heard a load's marker would otherwise
 * resolve, by g1, the string that load resealed. The tab takes the marker only at the load and in a consistent look.
 */
function storeNoteEvent(e) {
  if (e.key === null) {
    storeSeen.last = { raw: null, verdict: 'unknown' };
    storeSeen.prevSeal = null;
    storeSeen.marker = undefined; // equals no stored value (getItem gives a string or null): g1 can't resolve until the next look
    return;
  }
  if (e.key === TASKS_SEAL_KEY) {
    storeSeen.prevSeal = e.newValue;
    return;
  }
  if (e.key !== TASKS_KEY) return;
  const v = e.newValue;
  let verdict;
  if (v === null) verdict = 'unknown';
  else if (storeSeen.prevSeal !== null && storeSeen.prevSeal === sealOf(v)) verdict = '11';
  else if (storeLastSealed === null) verdict = 'unknown'; // the load has no list yet: nothing is known to be foreign or the same
  else if (storeKnownRaw(v)) verdict = 'same';
  else {
    verdict = 'foreign';
    storeAddForeign(sealOf(v));
  }
  storeSeen.last = { raw: v, verdict };
  storeSeen.prevSeal = null;
  if (verdict === '11' && storeDeciding) storeSeen.answered = v;
}

/**
 * A read of storage after the load that finds a list with a mismatched or missing seal: its string joins the foreign ones, unless it
 * is this tab's own list (or an answered one) or the last string received as '11' (a read between a 1.1 tab's two writes sees the
 * new seal over the list before it). The load's own reads add nothing.
 */
function storeNoteRead(read) {
  if (read.kind !== 'list' || storeLastSealed === null || sealStatus(read) === 'ok') return;
  storeNoteForeign(read.raw);
}

function storeNoteForeign(raw) {
  if (storeKnownRaw(raw)) return;
  const last = storeSeen.last;
  if (last && last.raw === raw && last.verdict === '11') return;
  storeAddForeign(sealOf(raw));
}

/** While a question waits behind the item dialog or a drag: a read of a string this tab knows is a consistent look. Any other read leaves the marker. */
function storeLookWhileWaiting(read) {
  if (!storeAsked || read.kind !== 'list' || sealStatus(read) !== 'ok') return;
  const last = storeSeen.last;
  if (read.raw === storeAsked.raw || storeKnownRaw(read.raw) || (last && last.raw === read.raw) || storeSeen.foreign.has(sealOf(read.raw))) {
    storeTakeMarker();
  }
}

/**
 * The third case of B29: a read whose seal matches but whose string is the old tab's (a third tab's load resealed it before the question
 * existed, or before this tab had read at all). It is a list that isn't this tab's own, and either is the last string received with the
 * verdict 'foreign', or isn't the last string and has its seal among the foreign ones. A string received as '11' is adopted. This is the
 * test that lets a decision ask (storeDecide); it names a string only by what was received about that very string.
 */
function storeThirdCase(read) {
  if (read.kind !== 'list' || storeLastSealed === null || storeKnownRaw(read.raw)) return false;
  const last = storeSeen.last;
  if (last && last.raw === read.raw) return last.verdict === 'foreign';
  return storeSeen.foreign.has(sealOf(read.raw));
}

/**
 * A read whose seal matches and isn't the string of the newest event, while that event was a foreign string this tab hasn't taken in: the
 * read is ahead of the events (two old-tab writes and a load's reseal in one batch: the first event's read already sees the last string).
 * Only storeSync uses it, and only to START a decision, never to ask: the 250 ms read classifies after every event has been noted, and
 * asks only about a string it has received as foreign (storeThirdCase), so a stale `last` (a foreign string whose decision has ended, which
 * stays in storeSeen.last) can never make a question about a 1.1 tab's string (PB-1b). Nor does that stale `last` start a decision:
 * one would hold back the adoption of the sealed read for 250 ms, and a 1.1 tab's Put back of that string within them (a list event alone,
 * its seal already stored) would be received as foreign and asked about (PB-1b-2). So `last` counts only if no decision has ended since
 * it was heard (storeSeen.settled, set by storeFinishDecision).
 */
function storeAheadOfForeign(read) {
  const last = storeSeen.last;
  return read.kind === 'list' && storeLastSealed !== null && !storeKnownRaw(read.raw) && !!(last && last !== storeSeen.settled && last.verdict === 'foreign' && !storeKnownRaw(last.raw));
}

/**
 * A read whose seal matches while the newest event this tab heard is a seal event for another string: the read is ahead of the events
 * (a batch handed over late: the first event's read already sees the last write). storeSync starts a decision for it, so that the 250 ms
 * read classifies it after every event has been noted: a string that arrived as a '11' is adopted, the old tab's resealed string asks (PB-1).
 */
function storeAheadOfEvents(read) {
  return read.kind === 'list' && storeLastSealed !== null && !storeKnownRaw(read.raw) && storeSeen.prevSeal !== null && storeSeen.prevSeal !== sealOf(read.raw);
}

/** Has the question's decision seen this fresh read's string before: the question's, this tab's list (or an answered one), or the last one received? */
function storeReceived(read) {
  if (read.kind !== 'list') return true;
  const last = storeSeen.last;
  return (storeAsked !== null && read.raw === storeAsked.raw) || storeKnownRaw(read.raw) || (last !== null && last.raw === read.raw);
}

/**
 * Classify a fresh read R while a question is asked: 'resolved' (a 1.1 tab has answered or written since: close with no answer and adopt),
 * 'asks' (the question stands, about R) or 'wait' (R matches nothing this tab has received: a gap; the caller classifies again with
 * `gap` after the re-check). An unreadable R is the caller's. The steps are in the brief's order (item 1), and steps 3 to 7 with a
 * matching seal are consistent looks.
 */
function storeClassify(R, gap) {
  const asked = storeAsked;
  if (R.kind !== 'list') return 'asks'; // 2: absent or ''
  const ok = sealStatus(R) === 'ok';
  const look = (verdict) => {
    if (ok) storeTakeMarker();
    return verdict;
  };
  if (asked && R.raw === asked.raw) return look('asks'); // 3
  if (ok && storeKnownRaw(R.raw)) return look('resolved'); // 4: what is stored is what Put back would write
  const last = storeSeen.last;
  if (last && last.raw === R.raw) { // 5
    if (last.verdict === '11' && ok) return look('resolved');
    if (last.verdict === 'foreign') return look('asks');
  }
  if (!ok) return 'asks'; // 6: a mismatched or missing seal
  if (storeSeen.foreign.has(sealOf(R.raw))) return look('asks'); // 7
  // 8: sealed, and it matches nothing this tab has received
  if (!gap) return 'wait';
  if (storeMarker() === storeSeen.marker) return 'resolved'; // g1: no load and no Keep moved the marker since the last consistent look
  const at = asked ? asked.at : 0;
  const stamped = R.list.some((item) => isObj(item) && ((typeof item.updatedAt === 'number' && item.updatedAt > at) || (typeof item.completedAt === 'number' && item.completedAt > at)));
  return stamped ? 'resolved' : 'asks'; // g2: a 1.1 change made after the question (1.0 writes neither field); g3: ask
}

// ---------- A seal mismatch: the 250 ms re-read, the response, then adoption ----------

function storeStartDecision() {
  if (storeDeciding) return;
  storeDeciding = true;
  storeArm(() => storeDecide(false), SEAL_REREAD_MS);
}

/**
 * Decide on a fresh read, in the timer's task, in a re-check (`gap` true) or when the item dialog or the drag has ended (storeFlush).
 * With a question asked: 'resolved' adopts and shows the notice (the question existed, though it waited unseen), 'asks' asks again
 * about the read, 'wait' arms the re-check. Without one: a matching seal is adopted (an ordinary change from a 1.1 tab) unless it is
 * the third case, and anything else is asked about.
 */
function storeDecide(gap) {
  storeGuarded(() => {
    const read = readStoredTasks();
    if (read.kind === 'unreadable') {
      storeEnterUnreadable();
      storeFinishDecision();
      return;
    }
    storeNoteRead(read);
    if (storeAsked) {
      const verdict = storeClassify(read, !!gap);
      if (verdict === 'resolved') {
        storeAdopt(read);
        storeUI.onSealBroken();
        storeFinishDecision();
      } else if (verdict === 'asks') {
        storeRespond(read);
      } else {
        storeArm(() => storeDecide(true), SEAL_REREAD_MS);
      }
      return;
    }
    const seal = sealStatus(read);
    if (seal === 'ok' || seal === 'none') {
      if (seal === 'ok' && storeThirdCase(read)) {
        storeRespond(read); // the old tab's list, resealed by a load before the question existed
        return;
      }
      // another tab's two writes have both landed: an ordinary change from a 1.1 tab
      storeAdopt(read);
      storeFinishDecision();
      return;
    }
    if (seal === 'missing' && storeLastSealed && storeLastSealed.raw === read.raw) {
      storeAdopt(read); // only the seal is gone: nothing was replaced, and the next commit writes it
      storeFinishDecision();
      return;
    }
    storeRespond(read);
  });
}

function storeMarker() {
  try { return localStorage.getItem(TASKS_SEAL_BROKEN_KEY); } catch (e) { return null; }
}

// ---------- The marker, and the hold that follows a marker that couldn't be written (v1.1.4, B33) ----------

// performance.now() when this page's last marker write threw (the storage is full), or null. The tab then holds its own deferred-deletion
// processor for 24 h (storeMarkerHold, which dueDeletesMayRead asks): another tab can't see the marker, so only this page can wait.
// performance.now() so that a clock set back can't shorten it. A reload drops it, and no key is added.
let storeMarkerFailedAt = null;

/**
 * Write hw.tasksSealBroken with the current time: the one helper that the load and Keep call (§4.4: a confirmed mismatch means code older
 * than 1.1 wrote the list, and the processors wait 24 h after it, §4.8). A write that throws changes nothing else (the caller still
 * reseals) and starts the page's own 24 h hold. Returns whether the marker was written.
 */
function storeWriteMarker() {
  try {
    localStorage.setItem(TASKS_SEAL_BROKEN_KEY, String(Date.now()));
    return true;
  } catch (e) {
    storeMarkerFailedAt = performance.now();
    return false;
  }
}

/** Is this page holding its processor because a marker write failed, within the last 24 h on performance.now()? */
function storeMarkerHold() {
  return storeMarkerFailedAt !== null && performance.now() - storeMarkerFailedAt < FILE_DELETE_DELAY_MS;
}

/**
 * A confirmed mismatch (code older than 1.1 or a hand edit wrote the list). Order: previous state, then the question (a dialog of
 * the page: storePutBackAnswer acts on its answer), then adoption. The question is about the string found now. A re-ask keeps `at`
 * and everything storeSeen knows.
 */
function storeRespond(read) {
  if (!storeLastSealed) {
    // The tab loaded unreadable data: nothing was ever sealed here, so there is nothing to put back.
    storeWriteSealOnly(read.raw);
    storeAdopt(read);
    storeFinishDecision();
    return;
  }
  storeAsked = { raw: read.raw, at: storeAsked ? storeAsked.at : Date.now() };
  if (read.kind === 'list') {
    storeNoteForeign(read.raw); // an absent or '' list adds nothing and never meets sealOf
    if (sealStatus(read) === 'ok') storeTakeMarker();
  }
  if (storeUI.adoptBlocked() || storeUI.dragging()) {
    storeWaitingBlocked = true; // storeFlush() resumes once the dialog has closed or the drag has ended
    return;
  }
  if (storeQuestionOpen) return;
  // 1. the previous state is the last sealed list (or the list a 1.1 tab wrote while this decision ran), and the tab shows it before the question
  storeTakeAnswered();
  state.tasks = taskEntries(parseStoredList(storeLastSealed.raw).list || []);
  storeDeferred = false;
  storeRenderDeferred = false;
  storeDraw();
  // 2. the question stays open until a button is clicked (or another 1.1 tab resolves it); nothing is written meanwhile
  storeQuestionOpen = true;
  storeUI.putBackOpen(STORE_PUT_BACK_QUESTION);
}

/**
 * The newest string received as '11' during this decision becomes the last sealed list, so that the question shows what Put back would
 * write and Put back never writes a list older than a 1.1 write this tab received. Returns whether it replaced the list on screen's source.
 */
function storeTakeAnswered() {
  const raw = storeSeen.answered;
  if (raw === null) return false;
  storeSeen.answered = null;
  if (parseStoredList(raw).kind !== 'list') return false;
  storeLastSealed = { raw };
  state.tasks = taskEntries(parseStoredList(raw).list);
  return true;
}

/**
 * The answer to the Put back question (a button's click handler): `putBack` true writes the last sealed list again, false keeps
 * what is stored. It reads storage afresh, in its own task, because the list may have changed while the question was open:
 *   - unreadable: the unreadable rule, nothing is written;
 *   - a fresh read that matches nothing this tab has received (a string whose events are still on their way): the answer is held and
 *     decided on the re-check's read (storeRunHeld), 250 ms later or when an event shows it resolved;
 *   - resolved by a 1.1 tab (storeClassify): adopt the stored list and write nothing, whatever the answer, and show the notice;
 *   - otherwise Put back writes the last sealed list (seal first), Keep writes the marker and the seal of the stored list when its seal
 *     doesn't match (no hw.tasks write) and adopts it, and the notice tells the user to close the other tab.
 * Then the question closes and the queue drains.
 */
function storePutBackAnswer(putBack) {
  storeGuarded(() => {
    if (!storeQuestionOpen) return;
    storeQuestionOpen = false;
    storeUI.putBackClose();
    storeDisarm(); // a re-check of the open question has nothing left to do
    const now = readStoredTasks();
    if (now.kind === 'unreadable') {
      storeEnterUnreadable(); // the unreadable rule wins: nothing is written over it
      storeFinishDecision();
      return;
    }
    storeNoteRead(now);
    const verdict = storeClassify(now, false);
    if (verdict === 'wait' || !storeReceived(now)) {
      storeHeld = { putBack };
      storeArm(() => storeRunHeld(true), SEAL_REREAD_MS);
      return;
    }
    storeAct(putBack, now, verdict);
  });
}

/** What an answer does once its fresh read is classified ('resolved' or 'asks'), at the click or after the hold. */
function storeAct(putBack, now, verdict) {
  if (verdict === 'resolved') {
    // a 1.1 tab answered, or wrote after answering: this tab adopts that list and writes nothing, whatever the button. The question
    // closed with no answer of this tab's: the old tab may still be open, so the user is told
    storeAdopt(now);
    storeUI.onSealBroken();
    storeFinishDecision();
    return;
  }
  if (putBack && storeSeen.answered !== null) {
    // a 1.1 write was received after the question showed its list: Put back would write an older one. Ask again, showing that list.
    storeRespond(now);
    return;
  }
  if (putBack) {
    if (!storeWriteTasks(storeLastSealed.raw)) {
      storeUI.onWriteFailed({ name: 'putBack' });
      const dropped = storeQueue.splice(0);
      // `dropped`: this commit never ran and wrote nothing, and Put back has shown the storage-full alert (R3). A done that took
      // this for its own failed write would keep records that nothing references.
      for (const spec of dropped) storeFinish(spec, { status: 'failed', ctx: {}, dropped: true });
    } else {
      // Put back's own sealed write settles the stored state: any later sealed string this tab doesn't know was written by a 1.1 tab
      // (the marker unchanged) or by a load's reseal (the marker moved), so the tab's marker is the stored one (DS-1)
      storeTakeMarker();
      if (now.kind === 'list') {
        // The stored list is the one on screen now, and its seal matches. The list it overwrote (the fresh read) stopped using its
        // files unless the list put back still references them: they are queued, never deleted here (§4.8, B8).
        queueFreedFiles(fileRefsOf(now.list), parseStoredList(storeLastSealed.raw).list || []);
      }
    }
  } else {
    // Keep: what is stored stays; only its seal is written, when it doesn't match, and the list is adopted. Keep writes the marker
    // first when it reseals (B33): the processors' 24 h hold (§4.8) must follow a live answer as it follows a load
    if (now.kind === 'list' && sealStatus(now) !== 'ok') {
      storeWriteMarker();
      storeWriteSealOnly(now.raw);
      storeTakeMarker(); // this tab's own marker write sends it no event
    } else if (now.kind === 'list') {
      storeTakeMarker(); // an adoption by an answer is a consistent look, after g3 as after any other step (DS-1)
    }
    storeLastSealed = { raw: now.kind === 'list' ? now.raw : '[]' };
    state.tasks = taskEntries(now.list);
    storeDraw();
  }
  storeUI.onSealBroken();
  storeFinishDecision();
}

/**
 * The held answer's decision: on a storage event or storeResync (`gap` false: only a 'resolved' ends the hold, since a seal event is often
 * read between a 1.1 tab's two writes and an early 'asks' isn't final) and at the re-check (`gap` true: it decides). It acts once.
 */
function storeRunHeld(gap) {
  storeGuarded(() => {
    if (!storeHeld) return;
    const read = readStoredTasks();
    if (read.kind === 'unreadable') {
      storeHeld = null;
      storeEnterUnreadable();
      storeFinishDecision();
      return;
    }
    storeNoteRead(read);
    const verdict = storeClassify(read, !!gap);
    if (!gap && verdict !== 'resolved') return;
    const { putBack } = storeHeld;
    storeHeld = null;
    storeDisarm();
    storeAct(putBack, read, verdict);
  });
}

/**
 * The question is open and storage may have changed (a storage event, the tab shown again, or its own re-check with `gap`): close it
 * with no answer if a 1.1 tab resolved it. A check that doesn't resolve takes a 1.1 write received meanwhile (it shows under the open
 * question), and a 'wait' arms the re-check. Each check replaces the pending re-check.
 */
function storeQuestionCheck(gap) {
  storeGuarded(() => {
    storeDisarm();
    if (!storeQuestionOpen) return;
    const read = readStoredTasks();
    if (read.kind === 'unreadable') return; // the question stays open: the answer's own read decides
    storeNoteRead(read);
    const verdict = storeClassify(read, !!gap);
    if (verdict === 'resolved') {
      storeQuestionOpen = false;
      storeUI.putBackClose();
      storeAdopt(read);
      storeUI.onSealBroken();
      storeFinishDecision();
    } else if (verdict === 'asks') {
      if (storeTakeAnswered()) storeDraw();
    } else {
      storeArm(() => storeQuestionCheck(true), SEAL_REREAD_MS);
    }
  });
}

/**
 * A dialog has closed or a drag has ended: do what was held back (the Put back question, an adopted list, or the draw of one).
 * Nothing happens while storeUI.adoptBlocked() or storeUI.dragging() is still true.
 */
function storeFlush() {
  if (storeUI.adoptBlocked() || storeUI.dragging()) return;
  if (storeWaitingBlocked) {
    storeWaitingBlocked = false;
    storeDecide(false);
  } else if (storeDeferred) {
    storeDeferred = false;
    storeSync();
  } else if (storeRenderDeferred) {
    storeRenderDeferred = false;
    storeDraw();
  }
}

/**
 * Another tab wrote hw.tasks or hw.tasksSeal (a storage event; localStorage.clear() too): check the seal and adopt.
 * The page's listener calls storeNoteEvent(e) for the event first, then this, for those keys only. While an answer is held or the question is
 * open it runs their check; while a question waits for the dialog or a drag it looks (a consistent look) and decides nothing.
 */
function storeSync() {
  if (!state.loaded) return;
  if (storeHeld) { storeRunHeld(false); return; }
  if (storeQuestionOpen) { storeQuestionCheck(false); return; }
  const read = readStoredTasks();
  if (storeDeciding) {
    if (read.kind === 'list') { storeNoteRead(read); storeLookWhileWaiting(read); }
    return;
  }
  if (read.kind === 'unreadable') {
    storeEnterUnreadable(); // the last readable list stays on screen, read-only
    return;
  }
  if (state.unreadable) {
    state.unreadable = false;
    storeUI.onReadable();
  }
  storeNoteRead(read);
  const seal = sealStatus(read);
  if (seal === 'ok' || seal === 'none') {
    // a read that matches but is the old tab's string (a load resealed it) is a decision, not an adoption: the question may be due
    if (seal === 'ok' && (storeThirdCase(read) || storeAheadOfEvents(read) || storeAheadOfForeign(read))) storeStartDecision();
    else storeAdopt(read);
  } else if (seal === 'missing' && storeLastSealed && storeLastSealed.raw === read.raw) {
    storeAdopt(read);
  } else {
    storeStartDecision();
  }
}

/**
 * Compare what the tab holds with what is stored, for the times when no storage event can be relied on to have reached it: when
 * the load finishes (events before `state.loaded` are dropped), on pageshow with `persisted`, and when the tab is shown again.
 * When the stored hw.tasks is not the string this tab last read or wrote, run storeSync(): the seal check, then adoption or a
 * decision. Nothing is written unless that check leads to the question. While the question is open it runs the question's check, while
 * an answer is held the held decision, and while a decision waits it does nothing: the events are noted, and the decision classifies
 * when it resumes.
 */
function storeResync() {
  if (!state.loaded) return;
  if (storeHeld) { storeRunHeld(false); return; }
  if (storeQuestionOpen) { storeQuestionCheck(false); return; }
  if (storeDeciding) return;
  const read = readStoredTasks();
  if (read.kind === 'unreadable') {
    if (!state.unreadable) storeSync();
    return;
  }
  storeNoteRead(read);
  const held = storeLastSealed ? storeLastSealed.raw : null;
  const stored = read.kind === 'list' ? read.raw : '[]';
  if (state.unreadable || stored !== held) storeSync();
}

// ---------- The load ----------

/**
 * The first read of hw.tasks, before IndexedDB is involved. Sets state.tasks (the list as read) and state.unreadable.
 * Writes: a missing seal (only when hw.tasks is present, readable and not ''). A mismatch is read again after 250 ms and
 * only then declared: the marker hw.tasksSealBroken, a reseal and the notice, on `pending` (a promise of that decision;
 * null when there is nothing to wait for). The caller sets state.loaded once `pending` has settled and the inline move has
 * run. Never writes hw.tasks.
 * @returns {{kind: string, error?: any, pending: Promise<void>|null}}
 */
function storeLoadBegin() {
  const read = readStoredTasks();
  const info = { kind: read.kind, error: read.error, pending: null };
  storeLastSealed = null;
  state.unreadable = false;
  // what this tab knows at the load (B29): the marker as it stands, and the list it read when its seal matches
  storeSeen.marker = storeMarker();
  storeSeen.last = read.kind === 'list' && sealStatus(read) === 'ok' ? { raw: read.raw, verdict: '11' } : null;
  if (read.kind === 'unreadable') {
    // nothing is written: no marker, no reseal
    state.unreadable = true;
    state.tasks = [];
    storeUI.onUnreadable();
    return info;
  }
  state.tasks = taskEntries(read.list);
  if (read.kind !== 'list') {
    storeLastSealed = { raw: '[]' };
    return info;
  }
  const seal = sealStatus(read);
  if (seal === 'ok') {
    storeLastSealed = { raw: read.raw };
  } else if (seal === 'missing') {
    storeWriteSealOnly(read.raw);
    storeLastSealed = { raw: read.raw };
  } else {
    // resolved in a `finally`: an error in the decision or in the render it makes must not leave the load waiting for ever
    info.pending = new Promise(resolve => setTimeout(() => {
      try { storeLoadDecide(); } finally { resolve(); }
    }, SEAL_REREAD_MS));
  }
  return info;
}

function storeLoadDecide() {
  const read = readStoredTasks();
  if (read.kind === 'unreadable') {
    state.unreadable = true;
    storeUI.onUnreadable();
    return;
  }
  state.tasks = taskEntries(read.list);
  if (read.kind !== 'list') {
    storeLastSealed = { raw: '[]' };
  } else {
    const seal = sealStatus(read);
    if (seal === 'mismatch') {
      // a broken seal: code older than 1.1 (or a hand edit) wrote the list. The marker first, then the reseal. A marker write that
      // throws still reseals (the notice still tells the user) and holds this page's processor for 24 h (B33)
      storeWriteMarker();
      storeWriteSealOnly(read.raw);
      storeUI.onSealBroken();
    } else if (seal === 'missing') {
      storeWriteSealOnly(read.raw);
    }
    storeLastSealed = { raw: read.raw };
  }
  // this tab's own marker write sent it no event: the marker it holds is the one stored now, or g1 would fail in every later gap
  storeTakeMarker();
  storeDraw();
}

// ---------- Files: ids, causes and the deferred-deletion queue (v1.1.3, brief items 1, 2 and 3) ----------

/**
 * A file id: `f_` and one or more of [a-z0-9] (frozen, roadmap §4.8). Ids of any other shape (a backup's `b_pre2_...`, `f_UPPER`,
 * `__proto__`) are not file ids: the queue never holds them, nothing deletes them, and an import never keeps them.
 */
function isFileId(v) {
  return typeof v === 'string' && /^f_[a-z0-9]+$/.test(v);
}

/** A new file id: `f_` and 12 characters of [a-z0-9] from crypto.getRandomValues (no modulo bias), so every id is a file id. */
function generateFileId() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < 12) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && out.length < 12; i++) {
      if (bytes[i] < 252) out += alphabet[bytes[i] % 36]; // 252 = 7 * 36: the rest would favour the first characters
    }
  }
  return 'f_' + out;
}

/**
 * Decode a data URL into a Blob (moved here from utils.js so the unit tests reach it). Everything after the FIRST comma is the data
 * (today's code kept only the text up to a second comma: a percent-encoded URL with a comma lost its tail). Base64 is decoded with
 * atob. Anything else is percent-decoded byte by byte: each %XX is that byte and any other character becomes its UTF-8 bytes; an
 * invalid escape throws. The MIME rule is unchanged (header.match(/:(.*?);/), else application/octet-stream). A URL with no comma,
 * or any decode failure, throws: the move leaves such an item inline and the import fails, so nothing is stored from bytes that
 * were never read.
 */
function dataURLToBlob(dataURL) {
  const comma = dataURL.indexOf(',');
  if (comma < 0) throw new Error('Invalid data URL: no comma');
  const header = dataURL.slice(0, comma);
  const data = dataURL.slice(comma + 1);
  const isBase64 = header.indexOf('base64') !== -1;
  const mime = (header.match(/:(.*?);/) || [,'application/octet-stream'])[1];
  let bytes;
  if (isBase64) {
    const byteString = atob(data);
    bytes = new Uint8Array(byteString.length);
    for (let i = 0; i < byteString.length; i++) bytes[i] = byteString.charCodeAt(i);
  } else {
    const out = [];
    const encoder = new TextEncoder();
    for (let i = 0; i < data.length;) {
      if (data[i] === '%') {
        const hex = data.slice(i + 1, i + 3);
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error('Invalid percent escape in a data URL');
        out.push(parseInt(hex, 16));
        i += 3;
      } else {
        const cp = data.codePointAt(i);
        for (const b of encoder.encode(String.fromCodePoint(cp))) out.push(b);
        i += cp > 0xffff ? 2 : 1;
      }
    }
    bytes = Uint8Array.from(out);
  }
  return new Blob([bytes], { type: mime });
}

/** The deadline of a put by Save or an import: 5 s, and 1 s more for each started 10 MB of the blob. The move uses 5 s flat. */
function filePutDeadlineMs(size) {
  const n = Number(size);
  return FILE_PUT_DEADLINE_MS + 1000 * (n > 0 ? Math.ceil(n / FILE_PUT_STEP_BYTES) : 0);
}

/**
 * Why a file action failed, for the notice and the alert: 'full' for an error named QuotaExceededError (the browser's storage is
 * full), 'unavailable' for anything else (a TimeoutError, an AbortError, an open that failed).
 */
function fileCauseOf(error) {
  return error && error.name === 'QuotaExceededError' ? 'full' : 'unavailable';
}

/**
 * Read-modify-write of a key that holds a JSON array (mp.pendingDeletes). It reads the key, parses it, calls `apply(list, ctx)`
 * on the parsed list (which patches it or returns a new array; nothing or a falsy value means no change) and writes the result
 * with one setItem inside try/catch. The key is never written when the result equals what was read, and never created for an
 * empty result. An unreadable value (present, not '', not an array) follows `onUnreadable`: 'replace' counts it as [] (so the write
 * replaces it with an array of only the caller's entries; ctx.replaced says so), 'skip' writes nothing and returns 'noop'.
 * @returns {{status: 'written'|'noop'|'failed', ctx: object, list?: any[]}}
 */
function listKeyCommit(key, apply, { onUnreadable = 'replace' } = {}) {
  const ctx = {};
  let raw;
  try {
    raw = localStorage.getItem(key);
  } catch (e) {
    return { status: 'failed', ctx };
  }
  const read = parseStoredList(raw);
  let list = read.list;
  if (read.kind === 'unreadable') {
    if (onUnreadable === 'skip') return { status: 'noop', ctx };
    ctx.replaced = true;
    list = [];
  }
  const out = apply(list, ctx);
  if (!out) return { status: 'noop', ctx };
  if (!out.length && read.kind !== 'list') return { status: 'noop', ctx }; // never creates the key for an empty result
  const newRaw = JSON.stringify(out);
  if (newRaw === raw) return { status: 'noop', ctx };
  try {
    localStorage.setItem(key, newRaw);
  } catch (e) {
    return { status: 'failed', ctx };
  }
  return { status: 'written', ctx, list: out };
}

/** The queue entries for some freed ids, each with a deadline 24 h after `now` (frozen format: [{id, notBefore}]). */
function newQueueEntries(ids, now) {
  return ids.map((id) => ({ id, notBefore: now + FILE_DELETE_DELAY_MS }));
}

/**
 * Queue freed files for deletion: one entry per distinct file id, appended to mp.pendingDeletes whatever the queue already holds
 * (an existing entry is never changed or removed: the processor lets the latest one decide). A malformed queue is replaced by
 * an array of the new entries (logged); a failed write is logged and nothing else happens, so no action is ever refused or
 * undone because of it (the orphan is accepted, §4.4). Never throws, never alerts.
 */
function queueFileDeletes(ids, now = Date.now()) {
  const unique = [...new Set(ids)].filter(isFileId);
  if (!unique.length) return { status: 'noop', ctx: {} };
  try {
    const result = listKeyCommit(PENDING_DELETES_KEY, (list) => list.concat(newQueueEntries(unique, now)), { onUnreadable: 'replace' });
    if (result.ctx.replaced) console.warn(PENDING_DELETES_KEY + ' was unreadable and has been replaced');
    if (result.status === 'failed') console.warn(PENDING_DELETES_KEY + " couldn't be written; these files stay as orphans:", unique);
    return result;
  } catch (e) {
    console.warn('queueing files for deletion failed; they stay as orphans', e);
    return { status: 'failed', ctx: {} };
  }
}

/** The file ids among `candidates` that no item of the stored `list` references any more (and that are file ids). */
function filesFreed(candidates, list) {
  const used = fileRefsOf(list);
  return [...candidates].filter((id) => isFileId(id) && !used.has(id));
}

/** Queue the candidates that the written list no longer references (an action's `done`, for 'written' only). */
function queueFreedFiles(candidates, writtenList) {
  return queueFileDeletes(filesFreed(candidates, writtenList));
}

/** A queue entry that the processor can act on: an object with a file id and a finite numeric notBefore. */
function isQueueEntry(e) {
  return isObj(e) && isFileId(e.id) && typeof e.notBefore === 'number' && Number.isFinite(e.notBefore);
}

/**
 * What a run of the processor has to do with a parsed queue at time `now`: `due` are the well-formed entries with
 * notBefore <= now, in queue order, as {id, notBefore}; `dropped` is the JSON text of each entry that isn't well-formed (it is
 * dropped without a delete: a stray `b_...` id can never delete a backup, §4.8). Entries that are not due yet are in neither.
 */
function planDueDeletes(list, now) {
  const due = [];
  const dropped = [];
  for (const e of list) {
    if (!isQueueEntry(e)) dropped.push(String(JSON.stringify(e)));
    else if (e.notBefore <= now) due.push({ id: e.id, notBefore: e.notBefore });
  }
  return { due, dropped };
}

/**
 * The later-entry rule (§4.8, frozen, both apps): does the queue hold an entry for `id` that is still in the future at `now`,
 * wherever it sits in the queue? Then a due entry of that id deletes nothing, so a file goes no sooner than 24 h after its last
 * release.
 */
function queueHoldsLaterEntry(list, id, now) {
  return list.some((e) => isQueueEntry(e) && e.id === id && e.notBefore > now);
}

/**
 * The fresh queue without the entries a run has processed: each `done` entry ({id, notBefore}) removes the first entry that has
 * both, each `dropped` text the first entry whose JSON text it is, one occurrence per processed entry, so entries appended
 * meanwhile (even for the same id) stay. Returns a new array.
 */
function removeQueueEntries(list, done, dropped) {
  const out = list.slice();
  for (const d of done) {
    const i = out.findIndex((e) => isQueueEntry(e) && e.id === d.id && e.notBefore === d.notBefore);
    if (i >= 0) out.splice(i, 1);
  }
  for (const text of dropped) {
    const i = out.findIndex((e) => String(JSON.stringify(e)) === text);
    if (i >= 0) out.splice(i, 1);
  }
  return out;
}

/** mp.protectedFiles as stored: { ok, ids }. Not ok when it is present and isn't a JSON array ('' counts as unreadable here). */
function readProtectedFiles() {
  let raw;
  try { raw = localStorage.getItem(PROTECTED_FILES_KEY); } catch (e) { return { ok: false, ids: new Set() }; }
  if (raw === null) return { ok: true, ids: new Set() };
  if (raw === '') return { ok: false, ids: new Set() };
  const read = parseStoredList(raw);
  if (read.kind !== 'list') return { ok: false, ids: new Set() };
  return { ok: true, ids: new Set(read.list.filter((x) => typeof x === 'string')) };
}

// ---------- Import and the read-only inline items (v1.1.3, brief items 4, 7 and 8) ----------

/**
 * An item's inline icon: its iconDataURL, unless the item has an iconId (v1.1.2, R8). An item whose iconId is set holds no inline
 * icon, whatever iconDataURL it still has: the user chose that icon (or an earlier move stored it), and the leftover is never
 * moved over it (§4.4). (Moved here from utils.js: the import's question and the unit tests use it.)
 */
const inlineIconOf = (task) => (task.iconId ? '' : task.iconDataURL || '');

/**
 * An attachment entry that is inline data: a dataURL and no id (§4.4, the rule Export and the brief use too). An entry with an id
 * is a stored reference, whatever else it carries: it is never moved, and it never makes its item read-only (v1.1.3, R4).
 */
const isInlineAttachment = (a) => isObj(a) && !!a.dataURL && !a.id;

/** An item that still holds inline data from before classic kept files in IndexedDB (the move needs IndexedDB for it). */
function holdsInlineData(task) {
  return !!inlineIconOf(task) || (Array.isArray(task.attachments) && task.attachments.some(isInlineAttachment));
}

/**
 * What an import file's entries hold, for the questions and the refusal while file storage is down. `entries` are the objects of
 * data.tasks (odd shapes are tolerated: an `attachments` that isn't an array counts as [], and entries that aren't objects are
 * skipped). hasFileData: a non-empty iconDataURL, a non-empty string iconId, an attachment with a dataURL or an id. hasMarkers:
 * `iconOmitted: true` on an item or `omitted: true` on an attachment (v2's export markers, §4.13).
 */
function importFileInfo(entries) {
  let hasFileData = false;
  let hasMarkers = false;
  for (const t of entries) {
    if (!isObj(t)) continue;
    if ((typeof t.iconDataURL === 'string' && t.iconDataURL) || (typeof t.iconId === 'string' && t.iconId)) hasFileData = true;
    if (t.iconOmitted === true) hasMarkers = true;
    if (!Array.isArray(t.attachments)) continue;
    for (const a of t.attachments) {
      if (!isObj(a)) continue;
      if (a.dataURL || a.id) hasFileData = true;
      if (a.omitted === true) hasMarkers = true;
    }
  }
  return { hasFileData, hasMarkers };
}

/** An item that holds an inline icon or an inline attachment of the stored list (the import's inline question), from a parsed list. */
function listHoldsInlineData(list) {
  return list.some((t) => isObj(t) && holdsInlineData(t));
}

const INLINE_CAUSE_ORDER = ['full', 'unavailable', 'unreadable'];
const INLINE_CAUSE_TEXT = {
  full: 'browser storage is full',
  unavailable: "file storage isn't available",
  unreadable: "their data couldn't be read",
};

/**
 * The words for the causes an inline item stays unmoved: every cause in the Set, in a fixed order, joined with "or". An empty Set
 * (an inline item that arrived after the load, by adoption or Put back) says that file storage isn't available.
 */
function inlineCauseText(causes) {
  const names = INLINE_CAUSE_ORDER.filter((c) => causes && causes.has && causes.has(c)).map((c) => INLINE_CAUSE_TEXT[c]);
  return names.length ? names.join(' or ') : INLINE_CAUSE_TEXT.unavailable;
}

// ---------- "Export raw data" (frozen, brief item 6) ----------

/**
 * The raw strings of the keys that are unreadable at this moment (hw.tasks, the custom themes), labelled by key name, as the
 * file `master-procrastinator-raw-<YYYY-MM-DD>.json`. Never any other key. null when no key is unreadable.
 * `getItem(key)` reads a raw string (localStorage.getItem); `now` is a time in ms.
 * @returns {{name: string, text: string}|null}
 */
function buildRawExport(getItem, now) {
  const keys = {};
  for (const key of [TASKS_KEY, CUSTOM_THEMES_KEY]) {
    const raw = getItem(key);
    if (parseStoredList(raw).kind === 'unreadable') keys[key] = raw;
  }
  if (!Object.keys(keys).length) return null;
  const exportedAt = new Date(now).toISOString();
  return {
    name: 'master-procrastinator-raw-' + exportedAt.slice(0, 10) + '.json',
    text: JSON.stringify({ rawExport: 1, exportedAt, keys }, null, 2),
  };
}

// ---------- The export from parts (v1.1.4, item 26) ----------

/** The attempts that `parts` makes with a new nonce before it gives up (a nonce that a user's text holds makes a count mismatch). */
const EXPORT_HOLD_TRIES = 8;

/** A random nonce for the export's tokens: base 36, a letter first (a token never looks like a number) and `_` last. */
function newExportNonce() {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const bytes = new Uint32Array(3);
  crypto.getRandomValues(bytes);
  return letters[bytes[0] % 26] + bytes[1].toString(36) + bytes[2].toString(36) + '_';
}

/**
 * Holds the data URLs of an export outside the export's text. `hold(dataURL)` takes a stored file's data URL right after its encode, makes
 * a Blob of its JSON text (`new Blob([JSON.stringify(dataURL)])`: the quotes and escapes included) and returns a sentinel whose toJSON()
 * gives a token (the nonce and the part's index); a value that isn't a string is returned as it is and makes no Blob. `parts(root)` runs
 * one `JSON.stringify(root, null, 2)`: with no sentinel it returns [that string] (today's file); otherwise it cuts the text at the quoted
 * tokens and puts each part's Blob in the token's place, so the array makes the same bytes as one stringify of the tree with the data
 * URLs in place, and no string of the size of the export is ever made. It accepts a text only when the nonce occurs in it exactly as often
 * as toJSON was called in that stringify and every index was used once; else it stringifies again with a new nonce (the skeleton only:
 * nothing is read or encoded again), and it throws after EXPORT_HOLD_TRIES. Correctness comes from that count check, not from the nonce:
 * a user's text that holds the nonce makes the count differ.
 * @param {function(): string} [makeNonce]
 */
function newExportHold(makeNonce) {
  const blobs = [];
  let nonce = '';
  let used = []; // the indexes toJSON gave in the current stringify
  return {
    hold(dataURL) {
      if (typeof dataURL !== 'string') return dataURL;
      const index = blobs.length;
      blobs.push(new Blob([JSON.stringify(dataURL)]));
      return { toJSON() { used.push(index); return nonce + index; } };
    },
    parts(root) {
      if (!blobs.length) return [JSON.stringify(root, null, 2)];
      for (let attempt = 0; attempt < EXPORT_HOLD_TRIES; attempt++) {
        nonce = String((makeNonce || newExportNonce)());
        if (!nonce) continue; // (an empty nonce would match everywhere)
        used = [];
        const text = JSON.stringify(root, null, 2);
        const seen = [];
        const pieces = [];
        let at = 0;
        let count = 0;
        for (let i = text.indexOf(nonce); i >= 0; i = text.indexOf(nonce, i + 1)) count++;
        if (count !== used.length || used.length !== blobs.length) continue; // the nonce occurs as often as toJSON was called (no text of the user's holds it), and every held value was in the tree
        const token = new RegExp('"' + nonce.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)"', 'g');
        let m;
        while ((m = token.exec(text)) !== null) {
          const index = Number(m[1]);
          seen.push(index);
          if (m.index > at) pieces.push(text.slice(at, m.index));
          pieces.push(blobs[index]);
          at = m.index + m[0].length;
        }
        if (seen.length !== blobs.length || ![...seen].sort((x, y) => x - y).every((index, i) => index === i)) continue; // every index once: the tokens in the text are the held values (in the text's order, which key positions decide)
        if (at < text.length) pieces.push(text.slice(at));
        return pieces;
      }
      throw new Error('the export could not be put together');
    },
  };
}

// ---------- Custom themes: read-modify-write (frozen behaviour, brief item 7) ----------

/**
 * The saved theme overwritten by the editor's result, at the moment of the write: the fresh theme, then the edited fields,
 * with `vars` merged key by key (v2's fields such as `shadow` and `v2` survive; the edited `particles` replace the stored
 * ones). `isPreset` is never added. `edited` is the editor's {name, vars, particles}.
 */
function mergeThemeOverwrite(fresh, edited) {
  return {
    ...fresh,
    ...edited,
    vars: { ...(isPlainObject(fresh.vars) ? fresh.vars : {}), ...(isPlainObject(edited.vars) ? edited.vars : {}) },
  };
}

/** The saved custom themes: { raw, kind, list } (the whole parsed array; entries that aren't themes are in it). */
function readStoredThemes() {
  const raw = localStorage.getItem(CUSTOM_THEMES_KEY);
  return { raw, ...parseStoredList(raw) };
}

// Theme commits that wait for the settle after a dialog, in order: { apply, done }.
const themesQueue = [];
let themesSettleTimer = null;

function themesRun(apply) {
  const read = readStoredThemes();
  const ctx = {};
  if (read.kind === 'unreadable') return { status: 'unreadable', ctx };
  const out = apply(read.list, ctx);
  if (!out) return { status: 'noop', ctx };
  const newRaw = JSON.stringify(out);
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, newRaw);
  } catch (e) {
    return { status: 'failed', ctx };
  }
  return { status: 'written', list: JSON.parse(newRaw), ctx };
}

function themesDrain() {
  themesSettleTimer = null;
  while (themesQueue.length) {
    const left = storeSettleLeft();
    if (left > 0) {
      if (themesSettleTimer === null) themesSettleTimer = setTimeout(themesDrain, Math.ceil(left));
      return;
    }
    const { apply, done } = themesQueue.shift();
    try {
      const result = themesRun(apply);
      if (done) done(result);
    } catch (error) {
      setTimeout(() => { throw error; }, 0); // a bug in a theme patch is surfaced, and the rest of the queue still runs
    }
  }
}

/**
 * Re-read the custom themes and write the patched list: nothing is written when the key is unreadable. `apply(list, ctx)`
 * patches the fresh list in place by id and returns it (or nothing for no change). Entries that aren't objects with a
 * string id are skipped by the caller's patch and written back as read.
 * The settle applies here too (see storeDialog): within SETTLE_MS of a dialog's close, or behind a commit that waits for it,
 * the commit doesn't read yet. It returns { status: 'queued', ctx: {} } and runs later, in order; `done(result)` gets the
 * result when the commit has run (at once when it ran at once), so a caller that needs the result uses `done`.
 * @returns {{status: 'written'|'noop'|'unreadable'|'failed'|'queued', list?: any[], ctx: object}}
 */
function themesCommit(apply, done) {
  if (themesQueue.length || storeSettleLeft() > 0) {
    themesQueue.push({ apply, done });
    if (themesSettleTimer === null) themesSettleTimer = setTimeout(themesDrain, Math.ceil(storeSettleLeft()));
    return { status: 'queued', ctx: {} };
  }
  const result = themesRun(apply);
  if (done) done(result);
  return result;
}
