// The update prompt (roadmap section 7 v1.7.0; the brief's item 5): "A new version is available" with Reload and ✕, in the static `#update-prompt` after
// `#toasts`; the line Settings > About shows for the update check (`updateText`); and the one message for checks that keep failing. Text only.
//
//   const prompt = createUpdatePrompt(document, { updates, store, worker, reloadPage });
//   prompt.outdated()          the one entry for "this tab is outdated": the store is marked FIRST (store.markOutdated()), then the prompt is shown
//   prompt.reload()            a press of Reload: resolves 'reloading', 'offline' or 'failed'; a call during a running one gets the same promise
//   prompt.taken()             another build was taken for this tab (v1.7.1): marked, then the safe path without a press
//   prompt.reloadFromNotice()  the store notices' Reload: also in a tab that is not outdated
//   prompt.status(), prompt.onStatus(fn)   the text of the running step or of the failure that stands there, '' otherwise (Settings > About shows it)
//   prompt.dispose()           ends its subscription, its listeners, its toast observer and its timer
//
// It is its own element, never a toast: there is one toast at a time, so as a toast it would end a pending Undo, be lost at the next action and move into an
// open dialog, where Reload would drop typed text. It never has the class `toast` (dialogs.js moves the first one it finds). CSS alone hides it while a toast
// shows and puts it under an open dialog's backdrop (styles/overlays.css); the page keeps room for it while it has text (styles/layout.css).
//
// Read out once: the element is a polite live region, turned `off` a second after a text was put in, but only if the page was visible with no toast and no
// dialog when it was put in. Otherwise it stays polite, and the next `different` verdict that finds the page so puts the text in again.
//
// ✕ empties it for LATER_MS; the first `different` verdict after that shows it again. The store's flag stays set whatever the prompt does.
//
// Reload (v1.7.1, item 5). A tab no worker serves gets the new build from the network, so it goes straight to the safe path, or says that it is offline. In a
// served one a plain reload gives the kept build again: it checks, has the worker bring the server's build (`worker.ready`) and take over, and says so when
// that failed; it never falls back to the network, or a broken release would get in that way. The running step always shows, whatever ✕ said; 'offline' and
// 'failed' stand there with the buttons until the next `different` verdict.
//
// The safe path is the one way to `reloadPage()`, one at a time, pressed for or not. Its text names the work it waits for; while only a dialog or a toast
// holds it, it says "Update ready" and no more. It waits for the user's own work (a save, an import, a restore, an
// export) without limit and for background work for 30 s at most (it may wait for another tab's lock without end; each of its steps survives a reload), lets
// one task go by (the code that waited for the same work runs first: an export then opens its question, a save shows its toast), and then looks and reloads
// in one step, without an await. Work again, a dialog, or a toast that has an Undo or an error in it: it waits for the end of that and starts over.
//
// A run nobody pressed for in this tab (`taken()`) stops instead of reloading over an undismissed `foreign` notice ("An older tab replaced your tasks"):
// the notice and its one-click Restore are in the page's memory only. The ordinary prompt stands there then; a press reloads.
//
// Any `<dialog>` in the page counts, open or not (dialogs.js closes a busy one for a moment and opens it again). It gets the words "Update ready" as its last
// line, since the prompt is under its backdrop. The dialogs that were there at a press (Settings, for About's Reload) don't count until they are used: a
// key, a pointer or a change inside one after the press, About's Reload aside, makes it one like any other, until Reload is pressed in it again.
//
// The focus is never lost: ✕ pressed with the focus inside gives it back to where it was (else the list, in the calendar its title), and so does a toast
// that arrives over the focused prompt (CSS is about to hide it, which would drop the focus to the body), or that leaves a closing dialog opened from the
// prompt (dialogs.js can't give the focus back to a hidden button); when the buttons go, a focus on them moves to the element itself. Giving it back
// never scrolls the page.

import { createBus } from '../core/bus.js';
import { backupWhen } from './data-model.js';
import { ACTION_TOAST_MS, showToast } from './toasts.js';

export const UPDATE_WORDS = Object.freeze({
  available: 'A new version is available',
  reload: 'Reload',
  later: 'Later',
  getting: 'Getting the new version…',
  waiting: 'Reloading when your changes are saved…',
  waitingImport: 'Reloading when the import is finished…',
  waitingRestore: 'Reloading when the restore is finished…',
  waitingExport: 'Reloading when the export is finished…',
  ready: 'Update ready',
  note: 'Update ready — reloads when you close this',
  notDownloaded: "The new version couldn't be downloaded. The app will keep trying.",
  offline: "This device is offline. Reload when it's connected again.",
  failures: "Couldn't check for updates. The app will keep trying; see Settings › About.",
  never: 'Not checked for updates yet.',
  same: 'Up to date. Last check: ',
  failed: 'The last check for updates failed: ',
  wasOffline: 'This device was offline at the last check for updates: ',
  lastCheck: 'Last check: ',
});

/** How long ✕ hides the prompt. */
export const LATER_MS = 4 * 60 * 60 * 1000;
/** How long after a text was put in the live region is turned off. */
export const QUIET_MS = 1000;
/** The failed checks in a row that are said once. */
export const FAILURES_SAID = 3;
/** How long the safe path waits in all for background work, and in all for toasts (a pointer over one stops its clock). */
export const HOLD_MS = 30_000;
/** The user's own work, which the safe path waits for without limit, with what it says meanwhile; an import and a restore are named before their saves. */
const USER_WORK = Object.freeze([
  ['import', UPDATE_WORDS.waitingImport], ['restore', UPDATE_WORDS.waitingRestore], ['export', UPDATE_WORDS.waitingExport], ['save', UPDATE_WORDS.waiting],
]);
/** What uses a dialog. Tab and the modifiers alone don't. */
const USES = Object.freeze(['input', 'change', 'pointerdown', 'keydown']);
const IDLE_KEYS = Object.freeze(['Tab', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta']);
/** A toast that is not reloaded over: one with an action, or an error. */
const HELD_TOAST = '.toast.toast-error, .toast > .toast-action';

/** Pure: About's line for the check's state (`updates.state()`) and the store's flag. */
export function updateText(state, outdated) {
  const last = state.last;
  const when = last === null ? '' : backupWhen(last.at);
  // `different` without the flag can't happen on the page (main.js marks the tab before anyone else hears the verdict); it reads as outdated.
  if (outdated || last?.verdict === 'different') {
    return last === null ? `${UPDATE_WORDS.available}.` : `${UPDATE_WORDS.available}. ${UPDATE_WORDS.lastCheck}${when}.`;
  }
  if (last === null) return UPDATE_WORDS.never;
  if (last.verdict === 'same') return `${UPDATE_WORDS.same}${when}.`;
  if (last.verdict === 'offline') return `${UPDATE_WORDS.wasOffline}${when}.`;
  return `${UPDATE_WORDS.failed}${when}.`;
}

function fail(what) {
  return new TypeError(`createUpdatePrompt: ${what}`);
}

/**
 * Resolves after one task, so after every pending microtask: `store.idle` settles before the exporter's own continuation, which opens its dialog. A
 * message, not a timer: a faked or throttled clock does not hold it.
 */
const nextTask = () => new Promise((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    resolve();
  };
  channel.port2.postMessage(null);
});

/** Resolves once `promise` has, or after `ms`; leaves no timer. */
const within = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  promise.then(() => {
    clearTimeout(timer);
    resolve();
  });
});

const isObj = (v) => v !== null && typeof v === 'object';
const has = (o, names) => isObj(o) && names.every((m) => typeof o[m] === 'function');

export function createUpdatePrompt(doc, options) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const { updates, store, worker, reloadPage } = options;
  const toast = options.toast ?? showToast; // a test seam, as about.js'
  if (!has(updates, ['state', 'onChange', 'check'])) throw fail('updates must be the update check');
  if (!has(store, ['markOutdated', 'state', 'idle', 'pending'])) throw fail('store must be the store');
  if (!has(worker, ['ready', 'takeOver', 'served'])) throw fail('worker must be the page\'s side of the service worker');
  if (typeof reloadPage !== 'function') throw fail('reloadPage must be a function');
  const box = doc.getElementById('update-prompt');
  if (box === null) throw fail('the page has no #update-prompt');

  const node = (tag, className, text) => {
    const e = doc.createElement(tag);
    e.className = className;
    e.textContent = text;
    return e;
  };
  const message = node('span', 'update-text', '');
  const reloadButton = node('button', 'small', UPDATE_WORDS.reload);
  reloadButton.type = 'button';
  const later = node('button', 'ghost-btn small icon-btn', '✕');
  later.type = 'button';
  later.setAttribute('aria-label', UPDATE_WORDS.later);

  let shown = false;
  let dismissedAt = null;
  /** The text now in the prompt was put in while it could be read out. */
  let heard = false;
  /** The prompt says why a Reload did not happen, until the next `different` verdict. */
  let refused = false;
  let quietTimer = null;
  /** The running Reload or safe path. */
  let running = null;
  /** Another build was taken while it ran. */
  let owed = false;
  /** Nobody has pressed Reload in this tab: the running safe path is `taken()`'s alone. */
  let unasked = false;
  /** The dialogs there at a press, unused since: the safe path does not wait for them. */
  let exempt = new Set();
  /** Looks again at what the safe path waits for (a dialog, a toast), or null. */
  let recheck = null;
  /** dialog -> its "Update ready" line. */
  const notes = new Map();
  let statusText = '';
  const bus = createBus();
  let said = false;
  /** The element the focus came into the prompt from. */
  let opener = null;
  /** The focus was in the prompt and the user has put it nowhere else since (a dialog's own controls aside). */
  let held = false;

  const openDialogs = () => [...doc.querySelectorAll('dialog[open]')];
  /** Visible, with no toast and no dialog: what is put in the page now is seen and read out. */
  const clear = () => doc.visibilityState !== 'hidden' && doc.getElementById('toasts').children.length === 0 && openDialogs().length === 0;

  function stopQuiet() {
    if (quietTimer !== null) clearTimeout(quietTimer);
    quietTimer = null;
  }

  /** Put `text` in the prompt, with or without its buttons; it is read out, and the region goes quiet a second later if it could be. */
  function say(text, buttons) {
    stopQuiet();
    box.setAttribute('aria-live', 'polite');
    heard = clear();
    if (!box.contains(message)) box.append(message);
    message.textContent = text;
    box.classList.toggle('is-long', text === UPDATE_WORDS.offline || text === UPDATE_WORDS.notDownloaded); // a line longer on a phone: the page keeps more room (styles/layout.css)
    if (buttons) {
      if (!box.contains(reloadButton)) box.append(reloadButton, later);
    } else {
      const active = doc.activeElement;
      if (active === reloadButton || active === later) {
        box.setAttribute('tabindex', '-1');
        box.focus({ preventScroll: true });
      }
      reloadButton.remove();
      later.remove();
    }
    if (heard) {
      quietTimer = setTimeout(() => {
        quietTimer = null;
        box.setAttribute('aria-live', 'off');
      }, QUIET_MS);
    }
  }

  function setStatus(text) {
    if (statusText === text) return;
    statusText = text;
    bus.emit('status', text);
  }

  /** The text of a running step: always shown, without the buttons. */
  function tell(text) {
    dismissedAt = null;
    if (!shown || statusText !== text) say(text, false);
    shown = true;
    refused = false;
    setStatus(text);
  }

  function giveBack() {
    if (opener !== null && opener !== doc.body) { // the body is no place
      opener.focus({ preventScroll: true });
      if (doc.activeElement === opener) return; // else it can't take it any more: gone, disabled, inert or hidden
    }
    const calendar = doc.getElementById('app')?.getAttribute('data-view') === 'calendar';
    doc.getElementById(calendar ? 'cal-title' : 'list')?.focus({ preventScroll: true });
  }

  const elsewhere = (e) => {
    if (!box.contains(e.target) && e.target.closest('dialog') === null) held = false;
  };
  const USED = ['focusin', 'pointerdown'];
  for (const type of USED) doc.body.addEventListener(type, elsewhere);

  box.addEventListener('focusin', (e) => {
    held = true;
    if (e.relatedTarget !== null && e.relatedTarget !== undefined && !box.contains(e.relatedTarget)) opener = e.relatedTarget;
  });
  box.addEventListener('focusout', (e) => {
    if (e.relatedTarget !== null && e.relatedTarget !== undefined && !box.contains(e.relatedTarget)) opener = null; // the user went on
  });

  later.addEventListener('click', () => {
    const inside = box.contains(doc.activeElement);
    stopQuiet();
    box.replaceChildren(); // empty: the page's room for it goes too
    box.setAttribute('aria-live', 'polite');
    shown = false;
    refused = false;
    dismissedAt = Date.now();
    setStatus('');
    if (inside) giveBack();
  });
  reloadButton.addEventListener('click', () => { reload(); });

  function outdated() {
    store.markOutdated(); // first: whatever happens to the prompt, the maintenance has stopped
    if (running !== null) return; // a Reload is waiting: the text is its own
    if (dismissedAt !== null) {
      const age = Date.now() - dismissedAt;
      if (age >= 0 && age < LATER_MS) return;
      dismissedAt = null;
    }
    if (!shown || refused || (!heard && clear())) {
      shown = true;
      refused = false;
      say(UPDATE_WORDS.available, true);
      setStatus('');
    }
  }

  /** A Reload that did not happen: the prompt says why and has its buttons again. */
  function refuse(why) {
    const text = why === 'offline' ? UPDATE_WORDS.offline : UPDATE_WORDS.notDownloaded;
    dismissedAt = null;
    shown = true;
    refused = true;
    say(text, true);
    setStatus(text);
    return why;
  }

  /** The dialogs the safe path waits for, bottom to top. */
  const dialogsInTheWay = () => [...doc.querySelectorAll('dialog')].filter((d) => !exempt.has(d));

  /** The top one says that the update is ready. The line goes in empty: a status is read out when its text comes. */
  function writeNotes(dialogs) {
    for (const [dialog, note] of notes) {
      if (dialogs.includes(dialog)) continue;
      note.remove();
      notes.delete(dialog);
    }
    const top = dialogs.at(-1);
    if (top === undefined || notes.has(top)) return;
    const note = node('p', 'update-note', '');
    note.setAttribute('role', 'status');
    notes.set(top, note);
    top.append(note);
    nextTask().then(() => { note.textContent = UPDATE_WORDS.note; });
  }

  const dialogsHold = () => {
    const dialogs = dialogsInTheWay();
    writeNotes(dialogs);
    return dialogs.length > 0;
  };
  const toastHolds = () => doc.querySelector(HELD_TOAST) !== null;
  /** A reload would lose this notice, and the user here may not have seen it. */
  const noticeHolds = () => unasked && store.state().notices.some((n) => n.kind === 'foreign');

  /** A safe path that ends without a reload, in a tab nobody pressed in: the prompt as for any waiting build. */
  function standBy() {
    writeNotes([]); // closing a dialog no longer reloads
    owed = false; // a take during the wait is this one
    say(UPDATE_WORDS.available, true);
    setStatus('');
    return 'held';
  }

  /** Resolves once `holds()` is false, or after `ms`: looked at now, whenever something comes or goes in the page, and when `recheck` is called. */
  const until = (holds, ms = Infinity) => new Promise((resolve) => {
    let timer = null;
    const look = () => {
      if (!holds()) end();
    };
    const watch = new doc.defaultView.MutationObserver(look);
    function end() {
      watch.disconnect();
      if (timer !== null) clearTimeout(timer);
      recheck = null;
      resolve();
    }
    recheck = look;
    watch.observe(doc.body, { childList: true, subtree: true });
    if (ms !== Infinity) timer = setTimeout(end, ms);
    look();
  });

  /** The user's work that is not done, as its USER_WORK row, or undefined. */
  const pendingWork = () => {
    const counts = store.pending();
    return USER_WORK.find(([kind]) => counts[kind] > 0);
  };

  /** Run `wait(left)` and give what is left of `left` ms. */
  async function spend(left, wait) {
    const from = Date.now();
    await wait(left);
    return left - Math.max(0, Date.now() - from); // a clock set back takes nothing
  }

  /** The safe path (see the header): 'reloading', or 'offline' in a tab no worker serves. */
  async function walk() {
    let forBackground = HOLD_MS;
    let forToasts = HOLD_MS;
    const held = dialogsInTheWay().length > 0 || toastHolds();
    tell(pendingWork()?.[1] ?? (held ? UPDATE_WORDS.ready : UPDATE_WORDS.waiting));
    for (;;) {
      await nextTask();
      for (let work = pendingWork(); work !== undefined; work = pendingWork()) {
        tell(work[1]);
        await store.idle({ kinds: [work[0]] });
      }
      if (forBackground > 0) {
        if (store.pending().background > 0) tell(UPDATE_WORDS.waiting);
        forBackground = await spend(forBackground, (ms) => within(store.idle({ kinds: ['background'] }), ms));
      }
      await nextTask();
      // No await from here to the reload: what is looked at is what is reloaded over.
      if (pendingWork() !== undefined) continue;
      if (noticeHolds()) return standBy();
      if (dialogsHold()) {
        tell(UPDATE_WORDS.ready); // nothing is being saved
        await until(dialogsHold);
        continue;
      }
      if (forToasts > 0 && toastHolds()) {
        tell(UPDATE_WORDS.ready);
        forToasts = await spend(forToasts, (ms) => until(toastHolds, ms));
        continue;
      }
      if (!worker.served() && navigator.onLine === false) return refuse('offline');
      reloadPage();
      return 'reloading';
    }
  }

  /** After a check, in a served tab: the worker brings the server's build and takes over, then the safe path. */
  async function fetched() {
    const answer = await worker.ready(updates.state().last);
    const got = answer === 'waiting' ? await worker.takeOver() : answer !== 'failed';
    if (got || owed) return walk();
    return refuse(navigator.onLine === false ? 'offline' : 'failed');
  }

  async function pressed() {
    if (!worker.served()) return navigator.onLine === false ? refuse('offline') : walk();
    tell(UPDATE_WORDS.getting);
    await updates.check();
    return fetched();
  }

  async function pressedInNotice() {
    tell(UPDATE_WORDS.getting);
    await updates.check();
    return store.state().outdated === true ? fetched() : walk();
  }

  function go(steps) {
    owed = false;
    running = steps().then((result) => {
      if (result === 'reloading') return result; // a page that is reloading takes no second press
      running = null;
      return owed ? go(walk) : result;
    });
    return running;
  }

  const exemptAll = () => {
    for (const d of doc.querySelectorAll('dialog')) exempt.add(d);
  };

  function reload() {
    unasked = false;
    if (running !== null) {
      exemptAll(); // pressed again, in Settings' About: that dialog is no reason to stay
      recheck?.();
      return running;
    }
    exempt = new Set();
    exemptAll(); // Settings, when About's Reload was pressed
    return go(pressed);
  }

  function reloadFromNotice() {
    if (running !== null) return reload();
    if (!worker.served()) {
      reloadPage();
      return Promise.resolve('reloading');
    }
    unasked = false;
    exempt = new Set();
    exemptAll();
    return go(pressedInNotice);
  }

  function taken() {
    store.markOutdated();
    if (running !== null) {
      owed = true;
      return;
    }
    unasked = true;
    exempt = new Set(); // nobody pressed anything
    go(walk);
  }

  const onUse = (e) => {
    if (exempt.size === 0 || (e.type === 'keydown' && IDLE_KEYS.includes(e.key)) || typeof e.target?.closest !== 'function') return;
    if (e.target.closest('.about-update') !== null) return; // its one control is About's Reload
    if (exempt.delete(e.target.closest('dialog'))) recheck?.();
  };
  for (const type of USES) doc.addEventListener(type, onUse, true);

  // A toast hides the prompt (overlays.css). The observer runs before the browser takes the focus from a hidden element, so it is moved out first. A
  // toast that a closing dialog moves here hides the prompt before dialogs.js gives the focus back: the focus is then on the body.
  const toasts = doc.getElementById('toasts');
  const Observer = doc.defaultView?.MutationObserver;
  const watcher = toasts === null || typeof Observer !== 'function' ? null : new Observer(() => {
    if (toasts.children.length === 0) return;
    const active = doc.activeElement;
    if (box.contains(active) || (held && (active === null || active === doc.body) && openDialogs().length === 0)) giveBack();
  });
  watcher?.observe(toasts, { childList: true });

  // Checks that keep failing are said once per page, at a moment the message is seen and costs no other one. `offline` never counts.
  const off = updates.onChange((state) => {
    if (said || state.last?.verdict !== 'failed' || state.failures < FAILURES_SAID) return;
    if (store.state().outdated === true || !clear()) return; // the next failed check tries again
    said = true;
    toast(doc, { text: UPDATE_WORDS.failures, timeoutMs: ACTION_TOAST_MS });
  });

  function dispose() {
    off();
    watcher?.disconnect();
    for (const type of USED) doc.body.removeEventListener(type, elsewhere);
    for (const type of USES) doc.removeEventListener(type, onUse, true);
    stopQuiet();
  }

  return Object.freeze({
    outdated, reload, taken, reloadFromNotice, status: () => statusText, onStatus: (fn) => bus.on('status', fn), dispose,
  });
}
