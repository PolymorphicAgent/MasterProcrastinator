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
  return true;
}

/** Write only the seal of a string (a reseal; no hw.tasks write). */
function storeWriteSealOnly(raw) {
  try {
    localStorage.setItem(TASKS_SEAL_KEY, sealOf(raw));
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
let storeTimer = null;
// The timer that drains the queue once the settle is over (null when none is set).
let storeSettleTimer = null;
// What the Put back question is about, from the moment this tab confirms a mismatch until it is answered or another 1.1 tab has
// resolved it: { raw, marker, resealed } (the stored hw.tasks string it found, hw.tasksSealBroken as this tab last saw it (null when
// absent), and the strings this tab saw resealed by a load, which are not a 1.1 tab's writes), or null.
let storeAsked = null;
// The Put back question is on screen (storeAsked is set; nothing is written until a button is clicked).
let storeQuestionOpen = false;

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

/** Draw an adopted list, unless a drag is in progress: then dragend draws it once (storeFlush). */
function storeDrawAdopted() {
  if (storeUI.dragging()) {
    storeRenderDeferred = true;
    return;
  }
  storeRenderDeferred = false;
  storeUI.render();
}

/** Adopt a read that matches (or is accepted): the list is the stored one, an absent or empty key is []. */
function storeAdopt(read) {
  return storeAdoptList(read.kind === 'list' ? read.raw : '[]', read.list);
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

function storeFinish(spec, result) {
  if (spec.done) spec.done(result);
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
    // The change stays on screen and in memory (Export includes it); the next mutation re-reads storage (item 10).
    state.tasks = taskEntries(JSON.parse(newRaw));
    storeUI.render();
    storeUI.onWriteFailed(spec);
    return storeFinish(spec, { status: 'failed', ctx });
  }
  const written = JSON.parse(newRaw);
  storeLastSealed = { raw: newRaw };
  storeDeferred = false;
  storeRenderDeferred = false;
  state.tasks = taskEntries(written);
  storeUI.render();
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
  storeDeciding = false;
  storeWaitingBlocked = false;
  storeAsked = null;
  storeQuestionOpen = false;
  storeDrain();
}

// ---------- A seal mismatch: the 250 ms re-read, the response, then adoption ----------

function storeStartDecision() {
  if (storeDeciding) return;
  storeDeciding = true;
  storeTimer = setTimeout(storeDecide, SEAL_REREAD_MS);
}

function storeDecide() {
  storeTimer = null;
  const read = readStoredTasks();
  if (read.kind === 'unreadable') {
    storeEnterUnreadable();
    storeFinishDecision();
    return;
  }
  if (storeAsked) {
    // This tab has an unanswered question (it waited for a dialog or a drag, or is asked again). Only a list that another 1.1 tab
    // wrote after answering ends it. The same string resealed, a list after a change of the marker, and a new write from the old
    // tab all ask again, about the string stored now; the last sealed list stays the previous state.
    if (storeResolvedBy11(read, storeAsked)) {
      storeAdopt(read);
      storeFinishDecision();
    } else {
      storeRespond(read);
    }
    return;
  }
  const seal = sealStatus(read);
  if (seal === 'ok' || seal === 'none') {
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
}

function storeMarker() {
  try { return localStorage.getItem(TASKS_SEAL_BROKEN_KEY); } catch (e) { return null; }
}

/**
 * Has a 1.1 tab answered, or written after answering? The stored hw.tasks is a readable list whose string differs from the one the
 * question was about, its seal matches, and it is not a string that a load resealed (storeNoteReseal). (The same string resealed
 * by a load or by Keep is not that: the old tab's write is still there. A list that a 1.1 tab wrote after such a load is.)
 */
function storeResolvedBy11(read, asked) {
  return !!asked && read.kind === 'list' && read.raw !== asked.raw && sealStatus(read) === 'ok' && !asked.resealed.includes(read.raw);
}

/**
 * Called whenever this tab looks at storage while a question is asked (a storage event, the tab shown again). A load that finds
 * the old tab's list writes hw.tasksSealBroken and reseals the string it found, so a changed marker together with a matching
 * seal means that string was resealed by a load: the old tab's write is still there, whatever the marker says afterwards. The
 * string is remembered, and the marker with it, so that a 1.1 tab's answer and edits after that load are still told apart from it.
 */
function storeNoteReseal(read) {
  const asked = storeAsked;
  if (!asked || read.kind !== 'list' || sealStatus(read) !== 'ok') return;
  const marker = storeMarker();
  if (marker === asked.marker) return;
  asked.marker = marker;
  asked.resealed.push(read.raw);
}

/**
 * A confirmed mismatch (code older than 1.1 or a hand edit wrote the list). Order: previous state, then the question (a dialog of
 * the page: storePutBackAnswer acts on its answer), then adoption. The question is about the string found now.
 */
function storeRespond(read) {
  if (!storeLastSealed) {
    // The tab loaded unreadable data: nothing was ever sealed here, so there is nothing to put back.
    storeWriteSealOnly(read.raw);
    storeAdopt(read);
    storeFinishDecision();
    return;
  }
  storeAsked = { raw: read.raw, marker: storeMarker(), resealed: [] };
  if (storeUI.adoptBlocked() || storeUI.dragging()) {
    storeWaitingBlocked = true; // storeFlush() resumes once the dialog has closed or the drag has ended
    return;
  }
  if (storeQuestionOpen) return;
  // 1. the previous state is the last sealed list, and the tab shows it before the question
  state.tasks = taskEntries(parseStoredList(storeLastSealed.raw).list || []);
  storeDeferred = false;
  storeRenderDeferred = false;
  storeUI.render();
  // 2. the question stays open until a button is clicked (or another 1.1 tab resolves it); nothing is written meanwhile
  storeQuestionOpen = true;
  storeUI.putBackOpen(STORE_PUT_BACK_QUESTION);
}

/**
 * The answer to the Put back question (a button's click handler): `putBack` true writes the last sealed list again, false keeps
 * what is stored. It reads storage afresh, in its own task, because the list may have changed while the question was open:
 *   - unreadable: the unreadable rule, nothing is written;
 *   - resolved by a 1.1 tab (storeResolvedBy11): adopt the stored list and write nothing, whatever the answer;
 *   - otherwise Put back writes the last sealed list (seal first), Keep writes the seal of the stored list when it doesn't match
 *     (no hw.tasks write) and adopts it, and the notice tells the user to close the other tab.
 * Then the question closes and the queue drains.
 */
function storePutBackAnswer(putBack) {
  if (!storeQuestionOpen) return;
  const asked = storeAsked;
  storeQuestionOpen = false;
  storeUI.putBackClose();
  const now = readStoredTasks();
  if (now.kind === 'unreadable') {
    storeEnterUnreadable(); // the unreadable rule wins: nothing is written over it
  } else if (storeResolvedBy11(now, asked)) {
    storeAdopt(now);
  } else {
    if (putBack) {
      if (!storeWriteTasks(storeLastSealed.raw)) {
        storeUI.onWriteFailed({ name: 'putBack' });
        const dropped = storeQueue.splice(0);
        for (const spec of dropped) storeFinish(spec, { status: 'failed', ctx: {} });
      }
      // else: the stored list is the one on screen now, and its seal matches
    } else {
      // Keep: what is stored stays; only its seal is written, when it doesn't match, and the list is adopted
      if (now.kind === 'list' && sealStatus(now) !== 'ok') storeWriteSealOnly(now.raw);
      storeLastSealed = { raw: now.kind === 'list' ? now.raw : '[]' };
      state.tasks = taskEntries(now.list);
      storeUI.render();
    }
    storeUI.onSealBroken();
  }
  storeFinishDecision();
}

/** The question is open and storage may have changed (a storage event, the tab shown again): close it with no answer if a 1.1 tab resolved it. */
function storeQuestionCheck() {
  const read = readStoredTasks();
  if (!storeResolvedBy11(read, storeAsked)) return;
  storeQuestionOpen = false;
  storeUI.putBackClose();
  storeAdopt(read);
  storeFinishDecision();
}

/**
 * A dialog has closed or a drag has ended: do what was held back (the Put back question, an adopted list, or the draw of one).
 * Nothing happens while storeUI.adoptBlocked() or storeUI.dragging() is still true.
 */
function storeFlush() {
  if (storeUI.adoptBlocked() || storeUI.dragging()) return;
  if (storeWaitingBlocked) {
    storeWaitingBlocked = false;
    storeDecide();
  } else if (storeDeferred) {
    storeDeferred = false;
    storeSync();
  } else if (storeRenderDeferred) {
    storeRenderDeferred = false;
    storeUI.render();
  }
}

/**
 * Another tab wrote hw.tasks or hw.tasksSeal (a storage event; localStorage.clear() too): check the seal and adopt.
 * The page's listener calls this for those keys only.
 */
function storeSync() {
  if (!state.loaded) return;
  if (storeAsked) storeNoteReseal(readStoredTasks()); // also while the question waits for a dialog or a drag
  if (storeQuestionOpen) { storeQuestionCheck(); return; }
  if (storeDeciding) return;
  const read = readStoredTasks();
  if (read.kind === 'unreadable') {
    storeEnterUnreadable(); // the last readable list stays on screen, read-only
    return;
  }
  if (state.unreadable) {
    state.unreadable = false;
    storeUI.onReadable();
  }
  const seal = sealStatus(read);
  if (seal === 'ok' || seal === 'none') {
    storeAdopt(read);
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
 * decision. Nothing is written unless that check leads to the question.
 */
function storeResync() {
  if (!state.loaded) return;
  if (storeAsked) storeNoteReseal(readStoredTasks());
  if (storeQuestionOpen) { storeQuestionCheck(); return; }
  if (storeDeciding) return;
  const read = readStoredTasks();
  if (read.kind === 'unreadable') {
    if (!state.unreadable) storeSync();
    return;
  }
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
      // a broken seal: code older than 1.1 (or a hand edit) wrote the list. The marker first, then the reseal.
      try { localStorage.setItem(TASKS_SEAL_BROKEN_KEY, String(Date.now())); } catch (e) { /* the notice still tells the user */ }
      storeWriteSealOnly(read.raw);
      storeUI.onSealBroken();
    } else if (seal === 'missing') {
      storeWriteSealOnly(read.raw);
    }
    storeLastSealed = { raw: read.raw };
  }
  storeUI.render();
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
