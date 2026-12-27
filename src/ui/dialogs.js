// The dialog and the in-app confirm of the new app (roadmap section 7 v1.3.2, R2; the brief's item 13). The native `<dialog>` with
// `showModal()` gives the inert background, the top layer and Esc's close request. DOM only: every string a caller gives is put in the page
// with `textContent` or as an attribute value, never parsed as HTML (a caller that needs structure passes nodes it built), and the module
// reaches no storage and no network.
//
//   const d = openDialog(document, { title, content, actions, note, onAction, closeButton, dismissible, initialFocus, className });
//   d.element, d.body (the .dlg-body: a caller adds its own nodes), d.result (a promise of the settled value), d.close(value)
//   d.setBusy(on)  a boolean: while on, `aria-busy="true"` on the dialog, every action button and the close button `aria-disabled="true"` with
//                  their clicks ignored, and the dialog behaves as a non-dismissible one (Esc, `cancel`, a close request); `d.close()` from
//                  code still closes. Off restores all of it: each action goes back to its own state (an action that was disabled before stays
//                  disabled). `aria-disabled`, not `disabled`: a focused Save keeps the focus.
//   d.setAction(value, { disabled, reason, hidden })  (v1.3.8, item 11b) changes one action after open; each field is optional and keeps its value when
//                  absent. An unknown value or a wrongly typed field is a TypeError.
//
// An action is `{ label, value, kind, closes, disabled, reason, hidden }` (v1.3.8, item 11b: the last three are new and optional, so a caller that passes none
// behaves as before). `disabled: true` needs a non-empty `reason`: the button is disabled with a reason as menus.js does it (`aria-disabled="true"`, the
// reason as `title` and, through `aria-describedby`, a hidden node's text; its clicks are ignored and it keeps the focus, never the `disabled` attribute).
// `hidden: true` leaves the button out of the page's flow, the Tab order and the focus (a data dialog declares every action it can ever show at open, and
// shows one by `setAction`).
//   const yes = await confirmDialog(document, { title, text, confirmLabel, cancelLabel, danger, initialFocus });
//   topDialog()  the top open dialog this module made (its element) or null; the toasts and the menus host use it.
//   trapStep(count, index, shift)  the pure step of the Tab trap.
//   trapAround(list, active, shift)  its step from an element of the dialog that is no candidate, such as a heading that took the focus (v2.0.0, U24-1): the
//                  position of the first candidate after it, Shift the last before it, wrapping.
//
// Every argument is checked before the first DOM access (so Node can run the checks), and a message names the function and the field, never
// a value. Node and element checks use the document's own realm (`doc.defaultView`), never the globals `Node` and `Element`.

export const DISMISS = 'dismiss';

const CLASS_TOKENS = /^(?:[a-z0-9-]+(?: [a-z0-9-]+)*)?$/;
const KINDS = ['primary', 'secondary', 'danger'];
const CANDIDATES = 'button, [href], input, select, textarea, summary, [contenteditable]:not([contenteditable="false"]), [tabindex]';

let counter = 0;
/** The open dialogs of this module, bottom to top: { doc, dialog, title, host, dismissible, busy, settled, initialFocus, resolve, opener }. */
const frames = [];
/** doc -> the keydown listener this module put on it while it has a dialog. */
const listening = new Map();

function checkDoc(doc, fn) {
  if (doc === null || typeof doc !== 'object' || doc.defaultView === null || typeof doc.defaultView !== 'object' || doc.defaultView === undefined) {
    throw new TypeError(`${fn}: doc must be a document`);
  }
}

const isNode = (doc, x) => typeof doc.defaultView.Node === 'function' && x instanceof doc.defaultView.Node;

function checkString(value, fn, field) {
  if (typeof value !== 'string') throw new TypeError(`${fn}: ${field} must be a string`);
}

function checkBoolean(value, fn, field) {
  if (typeof value !== 'boolean') throw new TypeError(`${fn}: ${field} must be a boolean`);
}

/** doc -> { el, at }: the control of the latest pointer click. Safari (macOS, iOS) and WebKit on Windows do not focus a button on click, so `activeElement` is then <body>. */
const clicked = new WeakMap();
const CLICK_MS = 1000;

function onClick(e) {
  const t = e.target;
  const doc = e.currentTarget;
  if (e.detail === 0 || t === null || typeof t.closest !== 'function') return; // a keyboard "click" focuses its own control
  const el = t.closest('button, [href], input, select, textarea, summary, [tabindex]');
  if (el !== null) clicked.set(doc, { el, at: Date.now() });
}

function trackClicks(doc) {
  if (!clicked.has(doc)) {
    clicked.set(doc, null);
    doc.addEventListener('click', onClick, true);
  }
}

// the click that opens the first dialog happens before any dialog exists: listen on the page's document from the import on
if (typeof document === 'object' && document !== null && typeof document.addEventListener === 'function') trackClicks(document);

/** The control to give the focus back to: the focused one, else (focus on <body> or a container) the control just clicked. */
function openerOf(doc) {
  trackClicks(doc);
  const active = doc.activeElement;
  // a container is no opener: after a click WebKit on Windows reports the dialog itself (or <body>) as the active element
  if (active !== null && typeof active.matches === 'function' && active.matches(CANDIDATES)) return active;
  const c = clicked.get(doc);
  return c !== null && c !== undefined && Date.now() - c.at <= CLICK_MS ? c.el : null;
}

/** Can the focus go back to `el`? Connected, not disabled, not inside [inert] or a hidden element. */
function canFocus(el) {
  if (el === null || el === undefined || typeof el.focus !== 'function' || el.isConnected !== true) return false;
  if (typeof el.matches === 'function' && el.matches(':disabled')) return false;
  return el.closest('[inert], [hidden]') === null;
}

/** Pure: the next position of a Tab trap over `count` focusable elements, from `index` (-1 when the focus is on none of them). */
export function trapStep(count, index, shift) {
  if (!Number.isInteger(count) || count < 0) throw new TypeError('trapStep: count must be a non-negative integer');
  if (!Number.isInteger(index) || index < -1) throw new TypeError('trapStep: index must be an integer of at least -1');
  if (count === 0) return -1;
  if (shift) return index <= 0 ? count - 1 : index - 1;
  return index + 1 >= count ? 0 : index + 1;
}

/**
 * Pure (v2.0.0, U24-1): where a Tab goes from `active`, an element of the trap that is not one of `list` (the candidates, in DOM order): the position of the
 * first candidate that follows it in the document, Shift the last that precedes it; wrapping when there is none on that side; -1 for an empty list.
 */
export function trapAround(list, active, shift) {
  if (!Array.isArray(list)) throw new TypeError('trapAround: list must be an array');
  if (active === null || typeof active !== 'object' || typeof active.compareDocumentPosition !== 'function') throw new TypeError('trapAround: active must be a node');
  if (list.length === 0) return -1;
  const side = shift ? 2 : 4; // Node.DOCUMENT_POSITION_PRECEDING and _FOLLOWING: Node has no `Node` here
  const on = (el) => (active.compareDocumentPosition(el) & side) !== 0;
  if (shift) {
    const at = list.findLastIndex(on);
    return at === -1 ? list.length - 1 : at;
  }
  const at = list.findIndex(on);
  return at === -1 ? 0 : at;
}

/** The elements of `root` a Tab may reach, in DOM order (the brief's candidate rule; a radio group counts once). */
function candidatesOf(root) {
  const all = [...root.querySelectorAll(CANDIDATES)].filter((el) => {
    const tab = el.getAttribute('tabindex');
    if (tab !== null && Number.parseInt(tab, 10) < 0) return false;
    if (el.matches(':disabled')) return false;
    if (el.closest('[hidden], [inert]') !== null) return false;
    return el.getClientRects().length > 0;
  });
  const chosen = new Map(); // radio name -> the element that counts
  for (const el of all) {
    if (el.tagName === 'INPUT' && el.type === 'radio' && el.name !== '') {
      const have = chosen.get(el.name);
      if (have === undefined || (!have.checked && el.checked)) chosen.set(el.name, el);
    }
  }
  return all.filter((el) => !(el.tagName === 'INPUT' && el.type === 'radio' && el.name !== '') || chosen.get(el.name) === el);
}

const topOf = (doc) => {
  for (let i = frames.length - 1; i >= 0; i--) if (frames[i].doc === doc) return frames[i];
  return null;
};

/** The top open dialog this module made (the `<dialog>` element), or null. */
export function topDialog() {
  return frames.length === 0 ? null : frames[frames.length - 1].dialog;
}

function onKeydown(e) {
  const doc = e.currentTarget;
  const top = topOf(doc);
  if (top === null) return;
  if (e.key === 'Escape') {
    // Preventing this keydown stops the close request in every engine (preventing `cancel` alone fails at the second Esc).
    if (!top.dismissible || top.busy) e.preventDefault();
    return;
  }
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
  const target = e.target;
  const inside = top.dialog.contains(target);
  if (!inside && target !== doc.body && target !== doc.documentElement) return;
  if (typeof target.closest === 'function' && target.closest('.menu') !== null) return; // a menu handles its own Tab
  e.preventDefault();
  const list = candidatesOf(top.dialog);
  const active = doc.activeElement;
  let index = list.indexOf(active);
  if (index === -1 && active !== null && active.tagName === 'INPUT' && active.type === 'radio' && active.name !== '') {
    index = list.findIndex((el) => el.tagName === 'INPUT' && el.type === 'radio' && el.name === active.name);
  }
  // a focused element of the dialog that is no candidate (a heading that took the focus) steps to its neighbours, not to the ends
  const next = index === -1 && active !== null && top.dialog.contains(active) ? trapAround(list, active, e.shiftKey) : trapStep(list.length, index, e.shiftKey);
  if (next === -1) top.title.focus();
  else list[next].focus();
}

function listen(doc) {
  if (listening.has(doc)) return;
  doc.addEventListener('keydown', onKeydown, true);
  listening.set(doc, onKeydown);
}

function unlisten(doc) {
  if (!listening.has(doc) || frames.some((f) => f.doc === doc)) return;
  doc.removeEventListener('keydown', onKeydown, true);
  listening.delete(doc);
}

/** The `disabled`, `reason` and `hidden` of an action (or of a `setAction` change): types, and a reason whenever the result is disabled (`name` names the field's owner). */
function checkActionState(a, fn, name, previous = { disabled: false, reason: '' }) {
  if (a.disabled !== undefined) checkBoolean(a.disabled, fn, `${name}.disabled`);
  if (a.hidden !== undefined) checkBoolean(a.hidden, fn, `${name}.hidden`);
  if (a.reason !== undefined) checkString(a.reason, fn, `${name}.reason`);
  const disabled = a.disabled ?? previous.disabled;
  const reason = a.reason ?? previous.reason;
  if (disabled && reason === '') throw new TypeError(`${fn}: ${name}.reason must be a non-empty string when the action is disabled`);
}

function checkActions(actions, fn) {
  if (!Array.isArray(actions)) throw new TypeError(`${fn}: actions must be an array`);
  const seen = new Set();
  let needsHandler = false;
  actions.forEach((a, i) => {
    if (a === null || typeof a !== 'object') throw new TypeError(`${fn}: actions[${i}] must be an object`);
    checkString(a.label, fn, `actions[${i}].label`);
    if (typeof a.value !== 'string' || a.value === '') throw new TypeError(`${fn}: actions[${i}].value must be a non-empty string`);
    if (a.value === DISMISS) throw new TypeError(`${fn}: actions[${i}].value must not be the dismiss value`);
    if (seen.has(a.value)) throw new TypeError(`${fn}: actions[${i}].value must be unique`);
    seen.add(a.value);
    if (a.kind !== undefined && !KINDS.includes(a.kind)) throw new TypeError(`${fn}: actions[${i}].kind must be primary, secondary or danger`);
    if (a.closes !== undefined) checkBoolean(a.closes, fn, `actions[${i}].closes`);
    if (a.closes === false) needsHandler = true;
    checkActionState(a, fn, `actions[${i}]`);
  });
  return { values: seen, needsHandler };
}

/** Open a modal dialog; see the header. Returns a frozen { element, body, result, close(value = DISMISS), setBusy(on), setAction(value, change) }. */
export function openDialog(doc, options = {}) {
  checkDoc(doc, 'openDialog');
  if (options === null || typeof options !== 'object') throw new TypeError('openDialog: options must be an object');
  const {
    title, content = [], actions = [], note = '', onAction, closeButton = true, dismissible = true, initialFocus = 'first', className = '',
  } = options;
  if (typeof title !== 'string' || title === '') throw new TypeError('openDialog: title must be a non-empty string');
  const contentList = Array.isArray(content) ? content : [content];
  contentList.forEach((c, i) => {
    if (typeof c !== 'string' && !isNode(doc, c)) throw new TypeError(`openDialog: content${Array.isArray(content) ? `[${i}]` : ''} must be a string or a node`);
  });
  const { values, needsHandler } = checkActions(actions, 'openDialog');
  checkString(note, 'openDialog', 'note');
  if (onAction !== undefined && typeof onAction !== 'function') throw new TypeError('openDialog: onAction must be a function');
  if (needsHandler && typeof onAction !== 'function') throw new TypeError('openDialog: onAction is required when an action has closes: false');
  checkBoolean(closeButton, 'openDialog', 'closeButton');
  checkBoolean(dismissible, 'openDialog', 'dismissible');
  if (typeof initialFocus !== 'string' || !(initialFocus === 'first' || initialFocus === 'title' || values.has(initialFocus))) {
    throw new TypeError('openDialog: initialFocus must be first, title or the value of an action');
  }
  checkString(className, 'openDialog', 'className');
  if (!CLASS_TOKENS.test(className)) throw new TypeError('openDialog: className must be space-separated tokens of a-z, 0-9 and -');

  // From here on the DOM is used.
  const n = ++counter;
  const titleId = `mp-dlg-${n}-title`;
  const textId = `mp-dlg-${n}-text`;
  const dialog = doc.createElement('dialog');
  dialog.className = className === '' ? 'mp-dialog' : `mp-dialog ${className}`;
  dialog.setAttribute('aria-labelledby', titleId);

  const head = doc.createElement('div');
  head.className = 'dlg-head';
  const heading = doc.createElement('h2');
  heading.id = titleId;
  heading.tabIndex = -1;
  heading.textContent = title;
  head.append(heading);
  let closeX = null;
  if (closeButton && dismissible) {
    closeX = doc.createElement('button');
    closeX.type = 'button';
    closeX.className = 'ghost-btn icon-btn';
    closeX.setAttribute('aria-label', 'Close');
    closeX.textContent = '✕';
    head.append(closeX);
  }

  const body = doc.createElement('div');
  body.className = 'dlg-body';
  for (const c of contentList) {
    if (typeof c === 'string') {
      const p = doc.createElement('p');
      p.textContent = c;
      if (typeof content === 'string') {
        p.id = textId;
        dialog.setAttribute('aria-describedby', textId);
      }
      body.append(p);
    } else {
      body.append(c);
    }
  }

  dialog.append(head, body);
  const buttons = new Map();
  /** value -> { disabled, reason, hidden, why }: each action's own state (setBusy restores from it). */
  const states = new Map();
  if (actions.length > 0 || note !== '') {
    const bar = doc.createElement('div');
    bar.className = 'dlg-actions';
    if (note !== '') {
      const hint = doc.createElement('span');
      hint.className = 'dlg-note';
      hint.textContent = note;
      bar.append(hint);
    }
    for (const a of actions) {
      const b = doc.createElement('button');
      b.type = 'button';
      if (a.kind === 'primary') b.className = 'primary-btn';
      else if (a.kind === 'danger') b.className = 'danger-btn';
      b.textContent = a.label;
      buttons.set(a.value, b);
      bar.append(b);
      // the node `aria-describedby` points at while the action is disabled (menus.js' rule); hidden, outside the button
      const why = doc.createElement('span');
      why.hidden = true;
      why.id = `mp-dlg-${n}-reason-${buttons.size}`;
      bar.append(why);
      states.set(a.value, { disabled: a.disabled === true, reason: a.reason ?? '', hidden: a.hidden === true, why });
    }
    dialog.append(bar);
  }
  const host = doc.createElement('div');
  host.className = 'toast-host';
  host.setAttribute('role', 'status');
  host.setAttribute('aria-live', 'polite');
  dialog.append(host);

  const frame = {
    doc, dialog, title: heading, host, dismissible, busy: false, settled: false, initialFocus, resolve: null, opener: openerOf(doc),
  };
  const result = new Promise((resolve) => {
    frame.resolve = resolve;
  });

  const isShown = (value) => !states.get(value).hidden;
  const applyInitialFocus = () => {
    let target = null;
    if (initialFocus === 'first') target = candidatesOf(body)[0] ?? [...buttons.entries()].find(([value]) => isShown(value))?.[1] ?? heading;
    else if (initialFocus === 'title') target = heading;
    else target = isShown(initialFocus) ? buttons.get(initialFocus) : heading;
    target.focus();
  };

  function finish(value) {
    if (frame.settled) return;
    frame.settled = true;
    const at = frames.indexOf(frame);
    if (at !== -1) frames.splice(at, 1);
    const toast = host.querySelector('.toast');
    if (toast !== null) {
      const below = topOf(doc);
      const target = below !== null ? below.host : doc.getElementById('toasts');
      if (target !== null) {
        target.append(toast);
        toast.dispatchEvent(new Event('mp-moved'));
      }
    }
    if (dialog.open) dialog.close();
    dialog.remove();
    unlisten(doc);
    if (canFocus(frame.opener)) frame.opener.focus();
    // the opener is gone, or took no focus (an element that is not focusable, such as the container WebKit on Windows reports after a click): the dialog below
    if (doc.activeElement !== frame.opener || !canFocus(frame.opener)) {
      const below = topOf(doc);
      if (below !== null) below.title.focus();
    }
    frame.resolve(value);
  }

  /** Put one action's own state in the page: hidden, `aria-disabled` (its own disabled or the dialog's busy), `title` and the description. */
  function paint(value) {
    const b = buttons.get(value);
    const st = states.get(value);
    b.hidden = st.hidden;
    if (st.disabled || frame.busy) b.setAttribute('aria-disabled', 'true');
    else b.removeAttribute('aria-disabled');
    if (st.disabled) {
      b.title = st.reason;
      st.why.textContent = st.reason;
      b.setAttribute('aria-describedby', st.why.id);
    } else {
      b.removeAttribute('title');
      st.why.textContent = '';
      b.removeAttribute('aria-describedby');
    }
  }

  function setBusy(on) {
    checkBoolean(on, 'setBusy', 'on');
    if (frame.settled) return;
    frame.busy = on;
    if (on) dialog.setAttribute('aria-busy', 'true');
    else dialog.removeAttribute('aria-busy');
    for (const value of buttons.keys()) paint(value);
    if (closeX !== null) {
      if (on) closeX.setAttribute('aria-disabled', 'true');
      else closeX.removeAttribute('aria-disabled');
    }
  }

  function setAction(value, change) {
    if (typeof value !== 'string' || !buttons.has(value)) throw new TypeError('setAction: value must be the value of an action of this dialog');
    if (change === null || typeof change !== 'object') throw new TypeError('setAction: the change must be an object');
    const st = states.get(value);
    checkActionState(change, 'setAction', 'change', st);
    if (frame.settled) return;
    if (change.disabled !== undefined) st.disabled = change.disabled;
    if (change.reason !== undefined) st.reason = change.reason;
    if (change.hidden !== undefined) st.hidden = change.hidden;
    paint(value);
  }

  for (const value of buttons.keys()) paint(value);
  const handle = Object.freeze({ element: dialog, body, result, close: (value = DISMISS) => finish(value), setBusy, setAction });

  for (const a of actions) {
    buttons.get(a.value).addEventListener('click', () => {
      if (frame.busy || states.get(a.value).disabled) return;
      if (a.closes === false) {
        try {
          const out = onAction(a.value, handle);
          if (out !== null && typeof out === 'object' && typeof out.then === 'function') {
            out.then(undefined, (error) => setTimeout(() => { throw error; }, 0));
          }
        } catch (error) {
          setTimeout(() => { throw error; }, 0);
        }
      } else {
        finish(a.value);
      }
    });
  }
  if (closeX !== null) {
    closeX.addEventListener('click', () => {
      if (!frame.busy) finish(DISMISS);
    });
  }
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (dismissible && !frame.busy) finish(DISMISS);
  });
  dialog.addEventListener('close', () => {
    if (frame.settled) return;
    if (dismissible && !frame.busy) {
      finish(DISMISS);
      return;
    }
    // A close request with no key (an Android back gesture): open again in a later task, as classic's Put back question does.
    setTimeout(() => {
      if (frame.settled || dialog.open || !dialog.isConnected) return;
      dialog.showModal();
      applyInitialFocus();
    }, 0);
  });

  doc.body.append(dialog);
  frames.push(frame);
  listen(doc);
  try {
    dialog.showModal();
  } catch (error) {
    frames.splice(frames.indexOf(frame), 1);
    dialog.remove();
    unlisten(doc);
    throw error;
  }
  const shown = doc.querySelector('.toast');
  if (shown !== null) {
    host.append(shown);
    shown.dispatchEvent(new Event('mp-moved'));
  }
  applyInitialFocus();
  return handle;
}

/** A yes or no question in the page, never a browser dialog. Resolves true only for the confirm button; the safe answer has the focus. */
export function confirmDialog(doc, options = {}) {
  checkDoc(doc, 'confirmDialog');
  if (options === null || typeof options !== 'object') throw new TypeError('confirmDialog: options must be an object');
  const {
    title, text, confirmLabel = 'OK', cancelLabel = 'Cancel', danger = false, initialFocus = 'cancel',
  } = options;
  if (typeof title !== 'string' || title === '') throw new TypeError('confirmDialog: title must be a non-empty string');
  checkString(text, 'confirmDialog', 'text');
  checkString(confirmLabel, 'confirmDialog', 'confirmLabel');
  checkString(cancelLabel, 'confirmDialog', 'cancelLabel');
  checkBoolean(danger, 'confirmDialog', 'danger');
  if (initialFocus !== 'cancel' && initialFocus !== 'confirm' && initialFocus !== 'title') {
    throw new TypeError('confirmDialog: initialFocus must be cancel, confirm or title');
  }
  const handle = openDialog(doc, {
    title,
    content: text,
    className: 'mp-confirm',
    closeButton: false,
    actions: [
      { label: cancelLabel, value: 'cancel' },
      { label: confirmLabel, value: 'confirm', kind: danger ? 'danger' : 'primary' },
    ],
    initialFocus,
  });
  return handle.result.then((value) => value === 'confirm');
}
