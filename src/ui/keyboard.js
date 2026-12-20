// src/ui/keyboard.js (v1.3.7, item 9; roadmap section 3's `ui/keyboard`; O2): the page's `N` key for a new task. DOM only through the `doc` and `win` the
// caller passes (no global is read), so Node can test it with fakes; it reaches no storage and no network, and logs nothing.
//
//   newKeyAllowed(e, doc, { dragActive, menuOpen })  whether the keydown `e` opens the New dialog
//   wireNewKey(doc, win, { onNew, dragActive, menuOpen, live })  one `keydown` listener on `win`; returns `off()`
//
// Allowed only for `e.key === 'n'` (so not Shift+N), with no Ctrl, Meta or Alt, not a repeat, not inside an IME composition (`isComposing` or `keyCode` 229),
// not already handled (`defaultPrevented`), with no `dialog[open]` in `doc`, neither the target nor the focused element inside an input, textarea, select or
// editable element (classic's field rule: a focused card checkbox ignores `n` too, unlike toasts.js' `isTextEntry`), no drag in progress (`dragActive()`,
// v1.3.5's engine) and no menu open (`menuOpen()`: a menu is no dialog). A TypeError names the function and the argument.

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
