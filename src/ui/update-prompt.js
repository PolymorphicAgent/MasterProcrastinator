// The update prompt (roadmap section 7 v1.7.0; the brief's item 5): "A new version is available" with Reload and ✕, in the static `#update-prompt` after
// `#toasts`; the line Settings > About shows for the update check (`updateText`); and the one message for checks that keep failing. Text only.
//
//   const prompt = createUpdatePrompt(document, { updates, store, reloadPage });
//   prompt.outdated()   the one entry for "this tab is outdated": the store is marked FIRST (store.markOutdated()), then the prompt is shown
//   prompt.reload()     resolves 'reloading', 'offline' or 'dialog'; a call during a running one gets the same promise
//   prompt.dispose()    ends its subscription, its toast observer and its timer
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
// Reload waits for the user's own work (a save, an import, a restore, an export; never background work, which may wait for another tab's lock without
// limit), lets one task go by (the code that was waiting on the same work runs first: an export then opens its question or its warning) and then looks: a
// dialog that was not open at the press means the user may be typing in it, so the page stays; so does a browser that is offline (no worker serves the
// page yet: a reload would swap a working app for the browser's error page).
//
// The focus is never lost: ✕ pressed with the focus inside gives it back to where it was (else the list, in the calendar its title), and so does a toast
// that arrives over the focused prompt (CSS is about to hide it, which would drop the focus to the body), or that leaves a closing dialog opened from the
// prompt (dialogs.js can't give the focus back to a hidden button); when the buttons go, a focus on them moves to the element itself. Giving it back
// never scrolls the page.

import { backupWhen } from './data-model.js';
import { ACTION_TOAST_MS, showToast } from './toasts.js';

export const UPDATE_WORDS = Object.freeze({
  available: 'A new version is available',
  reload: 'Reload',
  later: 'Later',
  waiting: 'Reloading when your changes are saved…',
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
/** What Reload waits for. */
const WAITED_KINDS = Object.freeze(['save', 'import', 'restore', 'export']);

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

const isObj = (v) => v !== null && typeof v === 'object';
const has = (o, names) => isObj(o) && names.every((m) => typeof o[m] === 'function');

export function createUpdatePrompt(doc, options) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw fail('doc must be a document');
  if (!isObj(options)) throw fail('options must be an object');
  const { updates, store, reloadPage } = options;
  const toast = options.toast ?? showToast; // a test seam, as about.js'
  if (!has(updates, ['state', 'onChange'])) throw fail('updates must be the update check');
  if (!has(store, ['markOutdated', 'state', 'idle'])) throw fail('store must be the store');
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
  /** The prompt says the device was offline at a press of Reload, until the next `different` verdict. */
  let offlineNote = false;
  let quietTimer = null;
  let running = null;
  /** The dialogs open at a press of the running Reload: none of them stops it. */
  let atPress = new Set();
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
    box.classList.toggle('is-offline', text === UPDATE_WORDS.offline); // a line longer on a phone: the page keeps more room (styles/layout.css)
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
    offlineNote = false;
    dismissedAt = Date.now();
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
    if (!shown || offlineNote || (!heard && clear())) {
      shown = true;
      offlineNote = false;
      say(UPDATE_WORDS.available, true);
    }
  }

  /** A Reload that did not happen: the prompt, if it shows, says why and has its buttons again. */
  function refuse(why) {
    if (shown) {
      offlineNote = why === 'offline';
      say(offlineNote ? UPDATE_WORDS.offline : UPDATE_WORDS.available, true);
    }
    return why;
  }

  async function run() {
    if (navigator.onLine === false) return refuse('offline');
    if (shown) say(UPDATE_WORDS.waiting, false);
    await store.idle({ kinds: [...WAITED_KINDS] });
    await nextTask();
    // No await from here on: the look and the reload are one step. The page stayed usable during the wait.
    if (openDialogs().some((d) => !atPress.has(d))) return refuse('dialog');
    if (navigator.onLine === false) return refuse('offline');
    reloadPage();
    return 'reloading';
  }

  function reload() {
    if (running !== null) {
      for (const d of openDialogs()) atPress.add(d); // pressed again, in Settings' About: that dialog is no reason to stay
      return running;
    }
    atPress = new Set(openDialogs()); // Settings, when About's Reload was pressed
    running = run().then((result) => {
      if (result !== 'reloading') running = null; // a page that is reloading takes no second press
      return result;
    });
    return running;
  }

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
    stopQuiet();
  }

  return Object.freeze({ outdated, reload, dispose });
}
