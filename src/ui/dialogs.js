// The dialog and the in-app confirm of the new app (roadmap section 7 v1.3.2, R2; the brief's item 13). The native `<dialog>` with
// `showModal()` gives the inert background, the top layer and Esc's close request. DOM only: every string a caller gives is put in the page
// with `textContent` or as an attribute value, never parsed as HTML (a caller that needs structure passes nodes it built), and the module
// reaches no storage and no network.
//
//   const d = openDialog(document, { title, content, actions, note, onAction, closeButton, dismissible, initialFocus, className });
//   d.element, d.body (the .dlg-body: a caller adds its own nodes), d.result (a promise of the settled value), d.close(value)
//   d.setBusy(on)  a boolean: while on, `aria-busy="true"` on the dialog, every action button and the close button `aria-disabled="true"` with
//                  their clicks ignored, and the dialog behaves as a non-dismissible one (Esc, `cancel`, a close request); `d.close()` from
//                  code still closes. Off restores all of it. `aria-disabled`, not `disabled`: a focused Save keeps the focus.
//   const yes = await confirmDialog(document, { title, text, confirmLabel, cancelLabel, danger, initialFocus });
//   topDialog()  the top open dialog this module made (its element) or null; the toasts and the menus host use it.
//   trapStep(count, index, shift)  the pure step of the Tab trap.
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
  const next = trapStep(list.length, index, e.shiftKey);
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
  });
  return { values: seen, needsHandler };
}

/** Open a modal dialog; see the header. Returns a frozen { element, body, result, close(value = DISMISS), setBusy(on) }. */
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
    }
    dialog.append(bar);
  }
  const host = doc.createElement('div');
  host.className = 'toast-host';
  host.setAttribute('role', 'status');
  host.setAttribute('aria-live', 'polite');
  dialog.append(host);

  const frame = {
    doc, dialog, title: heading, host, dismissible, busy: false, settled: false, initialFocus, resolve: null, opener: doc.activeElement,
  };
  const result = new Promise((resolve) => {
    frame.resolve = resolve;
  });

  const applyInitialFocus = () => {
    let target = null;
    if (initialFocus === 'first') target = candidatesOf(body)[0] ?? buttons.values().next().value ?? heading;
    else if (initialFocus === 'title') target = heading;
    else target = buttons.get(initialFocus);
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
    else {
      const below = topOf(doc);
      if (below !== null) below.title.focus();
    }
    frame.resolve(value);
  }

  function setBusy(on) {
    checkBoolean(on, 'setBusy', 'on');
    if (frame.settled) return;
    frame.busy = on;
    const controls = [...buttons.values()];
    if (closeX !== null) controls.push(closeX);
    if (on) {
      dialog.setAttribute('aria-busy', 'true');
      for (const b of controls) b.setAttribute('aria-disabled', 'true');
    } else {
      dialog.removeAttribute('aria-busy');
      for (const b of controls) b.removeAttribute('aria-disabled');
    }
  }

  const handle = Object.freeze({ element: dialog, body, result, close: (value = DISMISS) => finish(value), setBusy });

  for (const a of actions) {
    buttons.get(a.value).addEventListener('click', () => {
      if (frame.busy) return;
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
