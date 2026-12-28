// src/ui/dialog-date.js (v1.5.2, item 4; roadmap sections 5 and 7): Move to date…'s dialog, the keyboard's way to give an item another day. One labelled date
// field (first focus, filled with the item's date), Cancel and Move; no `<form>`.
//
//   const to = await openDateDialog(document, { title, due });   // 'YYYY-MM-DD', or null (Cancel, Esc, ✕)
//
// `title` is the item's title (the heading names it), `due` its date or `''`. Enter in the field and Ctrl+Enter (Cmd+Enter) are Move, with the task dialog's
// guards: not while a text is being composed, not a repeated key, only as the top dialog. A value that is not a date (empty, half typed, a six-digit year), or a
// changed one before the year 1000 (v2.0.0, task-model.js' `isTypedDate`: a half-typed year), shows
// `moveDateNeeded` under the field and keeps the dialog open; the error goes at the next input. It sets a date and never clears one. It writes nothing: the caller
// does, after the dialog has closed. Every text goes in with `textContent`.

import { isDate } from '../core/time.js';
import { openDialog, topDialog } from './dialogs.js';
import { WORDS } from './list-model.js';
import { TASK_WORDS, isTypedDate } from './task-model.js';

const typeError = (what) => new TypeError(`openDateDialog: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
/** An Enter that is the person's own: not one that ends a composed text, not a key held down. */
const isEnter = (e) => e.key === 'Enter' && e.repeat !== true && e.isComposing !== true && e.keyCode !== 229;

let counter = 0;

export function openDateDialog(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const { title, due } = options;
  if (typeof title !== 'string') throw typeError('title must be a string');
  if (due !== '' && !isDate(due)) throw typeError("due must be a date or ''");

  const n = ++counter;
  const label = doc.createElement('label');
  label.className = 'field';
  const caption = doc.createElement('span');
  caption.textContent = WORDS.moveDateField;
  const input = doc.createElement('input');
  input.type = 'date';
  input.value = due;
  label.append(caption, input);
  // A sibling of the label, never inside it: an error would become part of the field's name.
  const error = doc.createElement('p');
  error.className = 'task-error';
  error.id = `move-date-error-${n}`;
  error.setAttribute('role', 'alert');
  error.hidden = true;

  let handle = null;
  let picked = null;

  function clearError() {
    error.textContent = '';
    error.hidden = true;
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }

  /** Move: close with the field's date, or say that there is none. */
  function attempt() {
    const { value } = input;
    if (value === due ? !isDate(value) : !isTypedDate(value)) { // the item's own date, however old, moves to itself
      error.textContent = ''; // emptied first, so a second Enter is read again
      error.hidden = false;
      error.textContent = WORDS.moveDateNeeded;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      input.focus();
      return;
    }
    picked = value;
    handle.close('move');
  }

  handle = openDialog(doc, {
    title: WORDS.moveDateTitle(title),
    content: [label, error],
    className: 'mp-move-date',
    actions: [
      { label: TASK_WORDS.cancel, value: 'cancel' },
      { label: WORDS.moveDateConfirm, value: 'move', kind: 'primary', closes: false },
    ],
    onAction: () => attempt(),
  });

  const onEnter = (e) => {
    if (topDialog() !== handle.element) return;
    e.preventDefault();
    attempt();
  };
  input.addEventListener('keydown', (e) => {
    if (isEnter(e) && e.ctrlKey !== true && e.metaKey !== true) onEnter(e);
  });
  handle.element.addEventListener('keydown', (e) => {
    if (isEnter(e) && (e.ctrlKey === true || e.metaKey === true)) onEnter(e);
  });
  input.addEventListener('input', clearError);

  return handle.result.then((value) => (value === 'move' ? picked : null));
}
