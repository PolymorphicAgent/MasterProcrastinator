// Toasts of the new app (roadmap section 7 v1.3.2, R1, S3; the brief's item 14): one at a time, text only, with an optional action (Undo).
//
//   const t = showToast(document, { text, action: { label: 'Undo', run, undo: true }, kind: 'info' | 'error', timeoutMs });
//   t.element, t.close(), t.closed (a promise: 'timeout', 'action', 'replaced' or 'closed')
//   createToastTimer({ ms, onEnd })  the pausable timer a toast uses: { pause(), resume(), stop(), remaining() }
//   setErrorAction(fn)   (v1.9.0) a toast of kind `error` without an action of its own asks `fn(text, opener)` for one (null: none); `opener` is the
//                        element with the focus when the toast came. main.js sets it once, for Report this; with no hook (null) nothing changes
//
// The text and the label are put in the page with `textContent`. A toast is shown in the `.toast-host` of the top dialog when one is open
// (the rest of the page is inert under a modal; dialogs.js moves a toast in at open and out at close), else in the page's `#toasts`. Both are
// live regions that exist before the toast arrives. The timer pauses while the pointer is over the toast or the focus is inside it (WCAG
// 2.2.1). For an action with `undo: true`, Ctrl+Z (Cmd+Z) outside a text field runs it (WCAG 2.1.1): Tab can't reach the last element of
// the page in 6 seconds. When the focus is inside the toast as it closes, it goes back to where it was (WCAG 2.4.3).

import { topDialog } from './dialogs.js';

export const TOAST_MS = 3200;
export const ACTION_TOAST_MS = 6000;
/** The largest delay `setTimeout` honours: a larger one runs at once. */
export const MAX_TIMER_MS = 2147483647;

const KINDS = ['info', 'error'];

/** The event dialogs.js dispatches on a toast after it has moved it to another host (see `showToast`). */
export const MOVED_EVENT = 'mp-moved';

function validMs(ms) {
  return typeof ms === 'number' && (ms === Infinity || (Number.isFinite(ms) && ms > 0 && ms <= MAX_TIMER_MS));
}

/** A timer that can be paused: starts at once, `onEnd` runs once; `ms` is Infinity (never ends, arms nothing) or in (0, MAX_TIMER_MS]. */
export function createToastTimer({ ms, onEnd } = {}) {
  if (!validMs(ms)) throw new TypeError('createToastTimer: ms must be Infinity or a number above 0 and at most MAX_TIMER_MS');
  if (typeof onEnd !== 'function') throw new TypeError('createToastTimer: onEnd must be a function');
  let left = ms;
  let startedAt = 0;
  let handle = null;
  let paused = false;
  let ended = false;
  let stopped = false;

  function arm() {
    if (left === Infinity) return;
    startedAt = Date.now();
    handle = setTimeout(() => {
      handle = null;
      left = 0;
      if (ended || stopped) return;
      ended = true;
      onEnd();
    }, left);
  }
  arm();

  return Object.freeze({
    pause() {
      if (paused || ended || stopped) return;
      paused = true;
      if (handle !== null) {
        clearTimeout(handle);
        handle = null;
        left = Math.max(0, left - (Date.now() - startedAt));
      }
    },
    resume() {
      if (!paused || ended || stopped) return;
      paused = false;
      arm();
    },
    stop() {
      stopped = true;
      if (handle !== null) clearTimeout(handle);
      handle = null;
    },
    remaining() {
      if (ended) return 0;
      if (left === Infinity || paused || handle === null) return left;
      return Math.max(0, left - (Date.now() - startedAt));
    },
  });
}

function checkDoc(doc) {
  if (doc === null || typeof doc !== 'object' || doc.defaultView === null || typeof doc.defaultView !== 'object' || doc.defaultView === undefined) {
    throw new TypeError('showToast: doc must be a document');
  }
}

function canFocus(el) {
  if (el === null || el === undefined || typeof el.focus !== 'function' || el.isConnected !== true) return false;
  if (typeof el.matches === 'function' && el.matches(':disabled')) return false;
  return el.closest('[inert], [hidden]') === null;
}

/** The input types that take text; an INPUT of any other type (checkbox, radio, button, range, color, file ...) leaves Ctrl+Z to the page. */
const TEXT_INPUT_TYPES = ['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'datetime-local', 'month', 'time', 'week'];

/**
 * True where Ctrl+Z (Cmd+Z) is the control's own undo: a TEXTAREA, a SELECT, a contenteditable and an INPUT that takes text (an
 * untyped one is a text field). A checkbox is not: the focus rests on it after the click that completed a task (v1.3.6, FX6-1).
 */
export function isTextEntry(el) {
  if (el === null || typeof el !== 'object') return false;
  if (el.isContentEditable === true || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = typeof el.type === 'string' && el.type !== '' ? el.type.toLowerCase() : 'text';
  return TEXT_INPUT_TYPES.includes(type);
}

/** The toast shown now (any host), or null. */
let current = null;

/** See `setErrorAction`. */
let errorAction = null;

/** Set, or with null take away, the hook that offers an action on an error toast without one. */
export function setErrorAction(fn) {
  if (fn !== null && typeof fn !== 'function') throw new TypeError('setErrorAction: fn must be a function or null');
  errorAction = fn;
}

/** Show a toast; see the header. Returns a frozen { element, close(), closed }. */
export function showToast(doc, options = {}) {
  checkDoc(doc);
  if (options === null || typeof options !== 'object') throw new TypeError('showToast: options must be an object');
  const { text, action: own = null, kind = 'info' } = options;
  if (typeof text !== 'string') throw new TypeError('showToast: text must be a string');
  if (own !== null) {
    if (typeof own !== 'object') throw new TypeError('showToast: action must be null or an object');
    if (typeof own.label !== 'string') throw new TypeError('showToast: action.label must be a string');
    if (typeof own.run !== 'function') throw new TypeError('showToast: action.run must be a function');
    if (own.undo !== undefined && typeof own.undo !== 'boolean') throw new TypeError('showToast: action.undo must be a boolean');
  }
  if (!KINDS.includes(kind)) throw new TypeError('showToast: kind must be info or error');
  if (options.timeoutMs !== undefined && !validMs(options.timeoutMs)) throw new TypeError('showToast: timeoutMs must be Infinity or a number above 0 and at most MAX_TIMER_MS');

  // From here on the DOM is used.
  const dialog = topDialog();
  const host = dialog !== null ? dialog.querySelector('.toast-host') : doc.getElementById('toasts');
  if (host === null) throw new TypeError('showToast: the page has no toast host');
  if (current !== null) current.end('replaced');
  // Read after the replaced toast gave the focus back: where the user was when this one came.
  const opener = doc.activeElement;
  const action = own === null && kind === 'error' && errorAction !== null ? errorAction(text, opener) ?? null : own;
  const timeoutMs = options.timeoutMs ?? (action === null ? TOAST_MS : ACTION_TOAST_MS);

  const element = doc.createElement('div');
  element.className = kind === 'error' ? 'toast toast-error' : 'toast';
  const span = doc.createElement('span');
  span.className = 'toast-text';
  span.textContent = text;
  element.append(span);
  const isUndo = action !== null && action.undo === true;
  let button = null;
  if (action !== null) {
    button = doc.createElement('button');
    button.type = 'button';
    button.className = 'small toast-action';
    button.textContent = action.label;
    if (isUndo) button.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
    element.append(button);
  }

  let done = false;
  let acted = false;
  let hover = false;
  let focused = false;
  let resolveClosed;
  const closed = new Promise((resolve) => {
    resolveClosed = resolve;
  });

  const onKey = (e) => {
    if (e.key !== 'z' && e.key !== 'Z') return;
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat) return;
    if (isTextEntry(e.target)) return;
    e.preventDefault();
    act();
  };

  function end(reason) {
    if (done) return;
    done = true;
    timer.stop();
    if (current === token) current = null;
    if (isUndo) doc.removeEventListener('keydown', onKey);
    const hadFocus = element.contains(doc.activeElement);
    element.remove();
    if (hadFocus) {
      if (canFocus(opener)) opener.focus();
      else {
        const top = topDialog();
        const title = top === null ? null : top.querySelector('h2');
        if (title !== null) title.focus();
      }
    }
    resolveClosed(reason);
  }

  function act() {
    if (done || acted || action === null) return;
    acted = true;
    try {
      action.run();
    } catch (error) {
      setTimeout(() => { throw error; }, 0);
    }
    end('action');
  }

  const timer = createToastTimer({ ms: timeoutMs, onEnd: () => end('timeout') });
  const sync = () => (hover || focused ? timer.pause() : timer.resume());
  element.addEventListener('mouseenter', () => { hover = true; sync(); });
  element.addEventListener('mouseleave', () => { hover = false; sync(); });
  element.addEventListener('focusin', () => { focused = true; sync(); });
  element.addEventListener('focusout', (e) => {
    if (e.relatedTarget !== null && element.contains(e.relatedTarget)) return;
    focused = false;
    sync();
  });
  // dialogs.js moves a toast between hosts and then dispatches `mp-moved` on it: Firefox and WebKit fire no focusout and no mouseleave for
  // an element that loses the focus or the pointer by a move, so the flags are read again from the live state and the timer follows them.
  element.addEventListener(MOVED_EVENT, () => {
    hover = element.matches(':hover');
    focused = element.contains(doc.activeElement);
    sync();
  });
  if (button !== null) button.addEventListener('click', act);
  if (isUndo) doc.addEventListener('keydown', onKey);

  const token = { end };
  current = token;
  host.append(element);
  return Object.freeze({ element, close: () => end('closed'), closed });
}
