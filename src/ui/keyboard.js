// src/ui/keyboard.js (v1.3.7, item 9; v1.3.8, item 10; v1.4.3, item 12; roadmap section 3's `ui/keyboard`; O2, U8): the page's `N` key for a new task, Ctrl+S for an
// export and (v1.4.3) Esc for leaving select mode. DOM only through the `doc` and `win` the caller passes (no global is read), so Node can test it with fakes; it reaches no storage and no network,
// and logs nothing.
//
//   newKeyAllowed(e, doc, { dragActive, menuOpen })  whether the keydown `e` opens the New dialog
//   wireNewKey(doc, win, { onNew, dragActive, menuOpen, live })  one `keydown` listener on `win`; returns `off()`
//   exportKeyAllowed(e)  whether the keydown `e` is Ctrl+S (or Cmd+S): see below
//   wireExportKey(doc, win, { onExport, live })  one `keydown` listener on `win`; returns `off()`
//   selectEscAllowed(e, doc, { dragActive, menuOpen })  whether the keydown `e` is an Esc that leaves select mode (v1.4.3): see `selectEscAllowed`
//   wireSelectEsc(doc, win, { onEsc, active, dragActive, menuOpen, live })  one `keydown` listener on `win`; returns `off()`
//
// Allowed only for `e.key === 'n'` (so not Shift+N), with no Ctrl, Meta or Alt, not a repeat, not inside an IME composition (`isComposing` or `keyCode` 229),
// not already handled (`defaultPrevented`), with no `dialog[open]` in `doc`, neither the target nor the focused element inside an input, textarea, select or
// editable element (classic's field rule: a focused card checkbox ignores `n` too, unlike toasts.js' `isTextEntry`), no drag in progress (`dragActive()`,
// v1.3.5's engine) and no menu open (`menuOpen()`: a menu is no dialog). A TypeError names the function and the argument.
//
// Export (v1.3.8, item 10; U8, F3's rule: Ctrl+S works "anywhere"): a match is `(ctrlKey || metaKey) && !altKey && !shiftKey` with `key` `s` or `S` (Caps Lock),
// not already `defaultPrevented`. No field, dialog, menu, drag or IME guard: the planner's probe 4 shows the key reaches a `window` listener from the body, a
// focused input and an input inside a `showModal()` dialog in Chromium, Firefox and WebKit. A match always gets `preventDefault()` (the browser's Save Page
// never opens), then `onExport()` unless the key repeats or `live()` is false. Decided: Alt is excluded (AltGr is Ctrl+Alt on Windows: AltGr+S types a letter),
// Shift is excluded (Ctrl+Shift+S is left to the browser), and a layout whose `key` is not `s` gets the browser's Save (Deferred). It calls only `onExport`.

import { isTextEntry } from './toasts.js';

/** The elements inside which `n` is typing (classic's rule, v1.1.4). */
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);

const inField = (el) => el !== null && el !== undefined && typeof el.closest === 'function' && el.closest(FIELD) !== null;

function checkGuards(fn, guards) {
  if (guards === null || typeof guards !== 'object') throw fail(fn, 'the options must be an object');
  if (typeof guards.dragActive !== 'function') throw fail(fn, 'dragActive must be a function');
  if (typeof guards.menuOpen !== 'function') throw fail(fn, 'menuOpen must be a function');
}

function checkDoc(fn, doc) {
  if (doc === null || typeof doc !== 'object' || typeof doc.querySelector !== 'function') throw fail(fn, 'doc must be a document');
}

/** Whether the keydown `e` should open the New dialog; see the header. */
export function newKeyAllowed(e, doc, guards) {
  checkDoc('newKeyAllowed', doc);
  checkGuards('newKeyAllowed', guards);
  if (e === null || typeof e !== 'object') throw fail('newKeyAllowed', 'e must be an event');
  if (e.key !== 'n') return false;
  if (e.ctrlKey === true || e.metaKey === true || e.altKey === true) return false;
  if (e.repeat === true || e.isComposing === true || e.keyCode === 229) return false;
  if (e.defaultPrevented === true) return false;
  if (doc.querySelector('dialog[open]') !== null) return false;
  if (inField(e.target) || inField(doc.activeElement)) return false;
  if (guards.dragActive()) return false;
  if (guards.menuOpen()) return false;
  return true;
}

/**
 * Listen for `N` on `win`: when `live()` is true and `newKeyAllowed`, the key's default is prevented and `onNew()` is called. `live` lets the caller turn
 * the key off for the page's life (a dead page, or one not ready). Returns `off()`, which removes the listener.
 */
export function wireNewKey(doc, win, options) {
  checkDoc('wireNewKey', doc);
  if (win === null || typeof win !== 'object' || typeof win.addEventListener !== 'function') throw fail('wireNewKey', 'win must be a window');
  if (options === null || typeof options !== 'object') throw fail('wireNewKey', 'the options must be an object');
  const { onNew, dragActive, menuOpen, live } = options;
  if (typeof onNew !== 'function') throw fail('wireNewKey', 'onNew must be a function');
  if (typeof live !== 'function') throw fail('wireNewKey', 'live must be a function');
  checkGuards('wireNewKey', { dragActive, menuOpen });
  const onKeydown = (e) => {
    if (!live()) return;
    if (!newKeyAllowed(e, doc, { dragActive, menuOpen })) return;
    e.preventDefault();
    onNew();
  };
  win.addEventListener('keydown', onKeydown);
  return () => win.removeEventListener('keydown', onKeydown);
}

/**
 * Whether the keydown `e` is the export key (Ctrl+S, or Cmd+S): `(ctrlKey || metaKey) && !altKey && !shiftKey`, `key` `s` or `S`, not `defaultPrevented`.
 * Pure: no guard looks at a field, a dialog, a menu or a drag.
 */
export function exportKeyAllowed(e) {
  if (e === null || typeof e !== 'object') throw fail('exportKeyAllowed', 'e must be an event');
  if (e.defaultPrevented === true) return false;
  if (e.ctrlKey !== true && e.metaKey !== true) return false;
  if (e.altKey === true || e.shiftKey === true) return false;
  return e.key === 's' || e.key === 'S';
}

/**
 * Listen for Ctrl+S on `win`: a match always has its default prevented; then, when it is no repeat and `live()` is true, `onExport()` is called. Returns
 * `off()`, which removes the listener.
 */
export function wireExportKey(doc, win, options) {
  checkDoc('wireExportKey', doc);
  if (win === null || typeof win !== 'object' || typeof win.addEventListener !== 'function') throw fail('wireExportKey', 'win must be a window');
  if (options === null || typeof options !== 'object') throw fail('wireExportKey', 'the options must be an object');
  const { onExport, live } = options;
  if (typeof onExport !== 'function') throw fail('wireExportKey', 'onExport must be a function');
  if (typeof live !== 'function') throw fail('wireExportKey', 'live must be a function');
  const onKeydown = (e) => {
    if (!exportKeyAllowed(e)) return;
    e.preventDefault();
    if (e.repeat === true || !live()) return;
    onExport();
  };
  win.addEventListener('keydown', onKeydown);
  return () => win.removeEventListener('keydown', onKeydown);
}

/**
 * Whether the keydown `e` is an Esc that may leave select mode (v1.4.3, item 12): `key` `Escape`, not already `defaultPrevented` (a menu, the drag engine and a dialog
 * take their own Esc and prevent it), not inside an IME composition (`isComposing` or `keyCode` 229), no `dialog[open]`, no menu open (`menuOpen()`), no drag in
 * progress (`dragActive()`), and the target not a text entry (`isTextEntry` of toasts.js: a focused search field, select or textarea keeps its native Esc; a
 * checkbox or a button does not).
 */
export function selectEscAllowed(e, doc, guards) {
  checkDoc('selectEscAllowed', doc);
  checkGuards('selectEscAllowed', guards);
  if (e === null || typeof e !== 'object') throw fail('selectEscAllowed', 'e must be an event');
  if (e.key !== 'Escape') return false;
  if (e.defaultPrevented === true) return false;
  if (e.isComposing === true || e.keyCode === 229) return false;
  if (doc.querySelector('dialog[open]') !== null) return false;
  if (guards.menuOpen()) return false;
  if (guards.dragActive()) return false;
  if (isTextEntry(e.target)) return false;
  return true;
}

/**
 * Listen for Esc on `win`: when `live()` and `active()` are true and `selectEscAllowed`, the key's default is prevented and `onEsc()` is called. `active` is whether select
 * mode is on; `live` turns the key off for the page's life. Returns `off()`, which removes the listener.
 */
export function wireSelectEsc(doc, win, options) {
  checkDoc('wireSelectEsc', doc);
  if (win === null || typeof win !== 'object' || typeof win.addEventListener !== 'function') throw fail('wireSelectEsc', 'win must be a window');
  if (options === null || typeof options !== 'object') throw fail('wireSelectEsc', 'the options must be an object');
  const { onEsc, active, dragActive, menuOpen, live } = options;
  if (typeof onEsc !== 'function') throw fail('wireSelectEsc', 'onEsc must be a function');
  if (typeof active !== 'function') throw fail('wireSelectEsc', 'active must be a function');
  if (typeof live !== 'function') throw fail('wireSelectEsc', 'live must be a function');
  checkGuards('wireSelectEsc', { dragActive, menuOpen });
  const onKeydown = (e) => {
    if (!live() || !active()) return;
    if (!selectEscAllowed(e, doc, { dragActive, menuOpen })) return;
    e.preventDefault();
    onEsc();
  };
  win.addEventListener('keydown', onKeydown);
  return () => win.removeEventListener('keydown', onKeydown);
}
