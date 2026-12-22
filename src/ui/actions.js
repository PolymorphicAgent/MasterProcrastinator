// src/ui/actions.js (v1.3.6, item 17; roadmap sections 4.3, 4.4 and 4.11): the list's actions. Each is ONE store operation, never a browser dialog, and
// each says what happened as a toast with an Undo (the words are list-model.js's `resultText`):
//
//   complete / un-complete   store.updateItem(target, { completed })         Undo: undoUpdates(store, [result])  (a task; an event is refused here)
//   dismiss / restore        store.updateItem(target, { completed })         Undo: undoUpdates(store, [result])  (an event, v1.4.0: the store stamps updatedAt and
//                                                                            sets or clears completedAt; the kind guard is this module's)
//   delete                   store.deleteItems([target])                      Undo: undoRemoval(store, result.removed)
//                            (a task whose files never moved asks first, then deleteItems([target], { confirmedInline: [id] }))
//   duplicate                store.duplicateItem(target)                      Undo: undoDuplicate(store, result)
//   set colour               store.updateItem(target, { color })              Undo: undoUpdates(store, [result])
//   move                     store.moveItem(target, place)                    Undo: undoMoves(store, [result])
//
//   const actions = createActions(doc, { store, lookup, ask, onExport });
//   actions.complete(key, checked), actions.dismiss(key), actions.restore(key), actions.remove(key), actions.duplicate(key), actions.setColor(key, color), actions.move(key, place)
//                            each resolves the store's result, or null (the item is not found, or an error was thrown again from a timer); never rejects
//   actions.openMenu(anchor, key, { focus })     the card's ⋯ menu: Duplicate, Set color… with the six swatches, Delete
//   actions.report(result, action, title)        the toast of a result (the drop uses it for a refusal of its own)
//
// `lookup(key)` gives `{ view, model }` for a card key from the FRESH views, or null: an action finds its item at the click, never from a held view. The target
// is the view's id, or `{ index }` for a view without a string id; a card whose id repeats (or an id-less card with an exact twin) is not deleted here (`repeatReasons`); the other actions on it act on the first item with that id (classic's rule). The toast names
// the item the result names (the removed entry's JSON, or the fresh view found by `result.id`), never the clicked card's. `ask` is the inline delete's
// question (a test seam): by default `confirmDialog`, or, when `onExport` is given (v1.3.8, item 21: the page's one exporter), the same question as a dialog
// with a third button, Export, between Keep (the focus) and Delete: it runs `onExport` and leaves the question open, so a person can keep a copy of the
// files that never moved before deleting the task. An Undo runs in a function that catches its own rejection and throws it again from a timer, and shows its own result's
// text. Nothing here writes storage or calls `mutateTasks`; no browser dialog is called.
// **Dismiss and Restore (v1.4.0, item 9)** check the view the target resolves to at the click: a card whose id repeats (`repeatReasons`: `repeatedId` or
// `identicalTwin`, as Delete checks) writes nothing and shows that reason as an error toast (the first item with the id may be a task or another event); a view
// that is not an event writes nothing and shows nothing; Restore also writes nothing once the event is over (`isEventOver` at `Date.now()`: it went over between
// the draw and the click, and the clock's draw removes the button). `complete` refuses an event view the same quiet way.

import { SWATCHES } from '../theme/presets.js';
import { isEventOver } from '../core/schema.js';
import { undoDuplicate, undoMoves, undoRemoval, undoUpdates } from '../core/undo.js';
import { DATA_WORDS } from './data-model.js';
import { confirmDialog, openDialog } from './dialogs.js';
import { openMenu, closeMenu, isMenuOpen } from './menus.js';
import { showToast } from './toasts.js';
import { WORDS, resultText } from './list-model.js';

const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (err) => setTimeout(() => { throw err; }, 0);

const hasId = (view) => typeof view.id === 'string' && view.id !== '';
const targetOf = (view) => (hasId(view) ? view.id : { index: view.index });

/** The title of the entry a delete removed: parsed from its JSON, or '' when it has none. */
function titleOfJson(json) {
  try {
    const item = JSON.parse(json);
    return isObj(item) && typeof item.title === 'string' ? item.title : '';
  } catch {
    return '';
  }
}

/**
 * The inline delete's question with an Export button (v1.3.8, item 21): Keep has the focus, Export runs `onExport` and leaves the question open, Delete is
 * the danger button. Resolves true only for Delete. `opts` is what `confirmDialog` takes.
 */
function askWithExport(doc, opts, onExport) {
  const handle = openDialog(doc, {
    title: opts.title,
    content: opts.text,
    className: 'mp-confirm',
    closeButton: false,
    actions: [
      { label: opts.cancelLabel, value: 'keep' },
      { label: DATA_WORDS.export, value: 'export', closes: false },
      { label: opts.confirmLabel, value: 'delete', kind: opts.danger === true ? 'danger' : 'primary' },
    ],
    onAction: (value) => (value === 'export' ? onExport() : undefined),
    initialFocus: 'keep',
  });
  return handle.result.then((value) => value === 'delete');
}

export function createActions(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function') throw typeError('createActions', 'doc must be a document');
  if (!isObj(options)) throw typeError('createActions', 'options must be an object');
  const { store, lookup, onExport } = options;
  if (onExport !== undefined && typeof onExport !== 'function') throw typeError('createActions', 'onExport must be a function');
  const ask = options.ask ?? (typeof onExport === 'function' ? (opts) => askWithExport(doc, opts, onExport) : (opts) => confirmDialog(doc, opts));
  if (!isObj(store) || ['tasks', 'updateItem', 'deleteItems', 'duplicateItem', 'moveItem'].some((n) => typeof store[n] !== 'function')) {
    throw typeError('createActions', 'store must be a store');
  }
  if (typeof lookup !== 'function') throw typeError('createActions', 'lookup must be a function');
  if (typeof ask !== 'function') throw typeError('createActions', 'ask must be a function');

  const titleById = (id) => {
    if (typeof id !== 'string') return '';
    const view = store.tasks().views.find((v) => v.id === id);
    return view === undefined ? '' : view.title;
  };

  const showText = (text, kind, action) => showToast(doc, { text, kind, action });

  /** The toast of an Undo's own result: no Undo of its own, never a success it didn't have. */
  function reportUndo(name, result) {
    const t = resultText(name, result, '');
    if (t !== null) showText(t.text, t.kind, null);
  }

  /** Run an Undo: it catches its own rejection and throws it again from a timer, and shows its own result. */
  function undoRunner(name, fn) {
    return async () => {
      try {
        reportUndo(name, await fn());
      } catch (err) {
        throwLater(err);
      }
    };
  }

  /** Show the toast of a store result; `undoName` and `undoFn` make its Undo. Returns nothing. */
  function report(result, action, title, undo = null) {
    let t;
    try {
      t = resultText(action, result, title);
    } catch (err) {
      throwLater(err);
      return;
    }
    if (t === null) return;
    const toastAction = t.undo && undo !== null ? { label: WORDS.undo, run: undoRunner(undo.name, undo.fn), undo: true } : null;
    showText(t.text, t.kind, toastAction);
  }

  /** Run one store call and report it; a call that throws (a wiring mistake) is thrown again from a timer and gives null. */
  async function perform(call, action, titleOf, undo) {
    let result;
    try {
      result = await call();
    } catch (err) {
      throwLater(err);
      return null;
    }
    report(result, action, titleOf(result), undo === null ? null : undo(result));
    return result;
  }

  const found = (key) => {
    const item = lookup(key);
    if (item === null || item === undefined) {
      showText(WORDS.missing, 'error', null);
      return null;
    }
    return item;
  };

  const none = () => '';

  function complete(key, checked) {
    const item = found(key);
    if (item === null) return Promise.resolve(null);
    if (item.view.kind === 'event') return Promise.resolve(null); // events are never completed (unreachable from the UI: an event card has no checkbox)
    const done = checked === true;
    return perform(
      () => store.updateItem(targetOf(item.view), { completed: done }),
      done ? 'complete' : 'uncomplete',
      (res) => titleById(res.id),
      (res) => ({ name: 'undoUpdates', fn: () => undoUpdates(store, [res]) }),
    );
  }

  /** Dismiss (`completed: true`) or Restore (`false`) the event of `key`; see the header for the checks made at the click. */
  function setDismissed(key, dismissed) {
    const item = found(key);
    if (item === null) return Promise.resolve(null);
    const { view } = item;
    if (item.model.deleteReason === WORDS.repeatedId || item.model.deleteReason === WORDS.identicalTwin) {
      showText(item.model.deleteReason, 'error', null); // the first item with this id may be another kind: nothing is written
      return Promise.resolve(null);
    }
    if (view.kind !== 'event') return Promise.resolve(null);
    if (!dismissed && isEventOver(view, Date.now())) return Promise.resolve(null);
    return perform(
      () => store.updateItem(targetOf(view), { completed: dismissed }),
      dismissed ? 'dismiss' : 'restore',
      (res) => titleById(res.id),
      (res) => ({ name: 'undoUpdates', fn: () => undoUpdates(store, [res]) }),
    );
  }

  const dismiss = (key) => setDismissed(key, true);
  const restore = (key) => setDismissed(key, false);

  async function remove(key) {
    const item = found(key);
    if (item === null) return null;
    const { view } = item;
    if (item.model.deleteReason === WORDS.repeatedId || item.model.deleteReason === WORDS.identicalTwin) {
      showText(item.model.deleteReason, 'error', null); // no target of its own: an Undo could not put it back (FX6-2)
      return null;
    }
    const opts = {};
    if (view.holdsInline === true) {
      if (!hasId(view)) {
        showText(WORDS.inlineNoId, 'error', null);
        return null;
      }
      let yes;
      try {
        yes = await ask({
          title: WORDS.inlineDeleteTitle,
          text: WORDS.inlineDelete,
          confirmLabel: WORDS.inlineDeleteConfirm,
          cancelLabel: WORDS.inlineDeleteCancel,
          danger: true,
        });
      } catch (err) {
        throwLater(err);
        return null;
      }
      if (yes !== true) return null;
      opts.confirmedInline = [view.id];
    }
    return perform(
      () => store.deleteItems([targetOf(view)], opts),
      'delete',
      (res) => (Array.isArray(res.removed) && res.removed.length > 0 ? titleOfJson(res.removed[0].json) : ''),
      (res) => ({ name: 'undoRemoval', fn: () => undoRemoval(store, res.removed) }),
    );
  }

  function duplicate(key) {
    const item = found(key);
    if (item === null) return Promise.resolve(null);
    return perform(
      () => store.duplicateItem(targetOf(item.view)),
      'duplicate',
      (res) => titleById(res.id),
      (res) => ({ name: 'undoDuplicate', fn: () => undoDuplicate(store, res) }),
    );
  }

  function setColor(key, color) {
    const item = found(key);
    if (item === null) return Promise.resolve(null);
    return perform(
      () => store.updateItem(targetOf(item.view), { color }),
      'color',
      none,
      (res) => ({ name: 'undoUpdates', fn: () => undoUpdates(store, [res]) }),
    );
  }

  function move(key, place) {
    const item = found(key);
    if (item === null) return Promise.resolve(null);
    return perform(
      () => store.moveItem(targetOf(item.view), place),
      'move',
      none,
      (res) => ({ name: 'undoMoves', fn: () => undoMoves(store, [res]) }),
    );
  }

  /** The card's ⋯ menu (F3's itemMenu without v1.4.2's Move to top and Swap). Opens, or closes when it is already open for this anchor. */
  function openCardMenu(anchor, key, menuOptions = {}) {
    if (isMenuOpen(anchor)) {
      closeMenu();
      return null;
    }
    const item = lookup(key);
    if (item === null || item === undefined) {
      showText(WORDS.missing, 'error', null);
      return null;
    }
    const { model } = item;
    const reason = model.reason ?? undefined;
    const blocked = model.reason !== null;
    const items = [
      { label: WORDS.menuDuplicate, disabled: blocked, reason, onSelect: () => { duplicate(key); } },
      { heading: WORDS.menuSetColor },
      ...SWATCHES.map((s) => ({
        swatch: s.value,
        label: s.name,
        checked: typeof model.color === 'string' && model.color.toLowerCase() === s.value,
        disabled: blocked,
        reason,
        onSelect: () => { setColor(key, s.value); },
      })),
      '-',
      {
        label: WORDS.menuDelete,
        danger: true,
        disabled: model.deleteReason !== null,
        reason: model.deleteReason ?? undefined,
        onSelect: () => { remove(key); },
      },
    ];
    return openMenu(doc, anchor, items, { focus: menuOptions.focus === 'last' ? 'last' : 'first' });
  }

  return Object.freeze({
    complete,
    dismiss,
    restore,
    remove,
    duplicate,
    setColor,
    move,
    openMenu: openCardMenu,
    report: (result, action, title, undo = null) => report(result, action, title, undo),
  });
}
