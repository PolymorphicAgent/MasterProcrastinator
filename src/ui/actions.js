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
//   moveTop / moveBottom     store.moveItem(target, { top: true } / { bottom: true })   Undo: undoMoves(store, [result])   (v1.4.2)
//   swap                     store.swapItems(idA, idB)                        Undo: undoSwap(store, result)               (v1.4.2)
//   reschedule               store.rescheduleItem(id, { from, to })           Undo: undoUpdates(store, [result], { unique: true })   (v1.5.2)
//
//   const actions = createActions(doc, { store, lookup, ask, onExport, peers, onMenu, askDate });
//   actions.complete(key, checked), actions.dismiss(key), actions.restore(key), actions.remove(key), actions.duplicate(key), actions.setColor(key, color), actions.move(key, place)
//   actions.moveToTop(key), actions.moveToBottom(key), actions.swap(key, otherKey)
//                            each resolves the store's result, or null (the item is not found, or an error was thrown again from a timer); never rejects
//   actions.reschedule(key, { from, to })        v1.5.2: move the item of `key` from the date `from` ('' for none) to `to`; resolves as above (null: nothing was asked of the store)
//   actions.rescheduleCheck(key)                 frozen { reason, from }: why a move of `key` can't start now (null: it can) and the item's date
//   actions.moveToDate(key)                      the ⋯ menu's Move to date…: the dialog, then `reschedule`
//   actions.openMenu(anchor, key, { focus })     the card's ⋯ menu: (a live card: Move to top, Move to bottom, Swap with…, Move to date…, a separator,) Duplicate, Set color… with the six swatches and the saved colors, Delete
//   actions.openSwap(anchor, key, { focus })     the swap picker (v1.4.2): one item per other live card, or null (a toggle; a source that can't swap shows its reason)
//   actions.report(result, action, title, undo, other)  the toast of a result (the drop uses it for a refusal of its own); `other` is a swap's second title
//
// **v1.4.2, the moves (item 8).** `lookup(key)`'s model says whether the card is live (`canMove`) and why a move refuses (`topReason`, `bottomReason`,
// `swapReason`): a click on a card that is not live any more (completed, held or past since the click) writes and shows nothing; a refusal shows its reason as an error
// toast and writes nothing. `swap` looks up both cards fresh: either gone is `WORDS.missing`; a target that is not live any more (the picker's entries are fixed when
// it opens) is `swapNotActive`; then the source's `swapReason`, then the target's own (its base reason: it is live, so it has company). `peers(key)` (the list's) gives
// the other live cards of the fresh Active section, `[{ key, view, model, position }]` (`position`: the 1-based place in the arranged section), for the picker; absent,
// the picker is empty. `onMenu(handle)` is called with every menu this module opens (the list keeps the element for its focus rule).
//
// **v1.5.2, another day (items 3 and 4).** One path for the calendar's drag and Move to date…. `reschedule(key, { from, to })`, in this order: `to` equal to `from` is
// nothing (no store call, no toast); a move of this key not settled yet says `datePending`; the item gone says `missing`; a `dateReason` (the lookup's:
// `rescheduleReason` over the fresh views) is its toast; `to` equal to the fresh date is nothing; else `rescheduleItem`, its toast and its Undo. **One move of an
// item at a time:** a write can wait 20 s for another tab's lock while the page still shows the old date, so the keys whose `reschedule` has not settled (written,
// refused, failed or thrown: always removed) are kept here, and nothing is queued for such a key. Move to date… (`moveToDate`, a live card only) looks the card up
// again at the choice (gone: `missing`; not live any more: nothing; `datePending` or a `dateReason`: its toast), then opens `askDate({ title, due }, key)` (default
// `openDateDialog`); its `from` is the date the dialog opened with.
//
// `lookup(key)` gives `{ view, model, dateReason }` for a card key from the FRESH views, or null: an action finds its item at the click, never from a held view. The target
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

import { ITEM_FIELDS, KEYS, hex6, isEventOver } from '../core/schema.js';
import { localDate } from '../core/time.js';
import { undoDuplicate, undoMoves, undoRemoval, undoSwap, undoUpdates } from '../core/undo.js';
import { DATA_WORDS } from './data-model.js';
import { openDateDialog } from './dialog-date.js';
import { confirmDialog, openDialog } from './dialogs.js';
import { openMenu, closeMenu, isMenuOpen } from './menus.js';
import { showToast } from './toasts.js';
import { WORDS, dateText, resultText } from './list-model.js';
import { colorChoices } from './tile-model.js';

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
  const { store, lookup, onExport, peers, onMenu } = options;
  if (onExport !== undefined && typeof onExport !== 'function') throw typeError('createActions', 'onExport must be a function');
  if (peers !== undefined && typeof peers !== 'function') throw typeError('createActions', 'peers must be a function');
  if (onMenu !== undefined && typeof onMenu !== 'function') throw typeError('createActions', 'onMenu must be a function');
  const ask = options.ask ?? (typeof onExport === 'function' ? (opts) => askWithExport(doc, opts, onExport) : (opts) => confirmDialog(doc, opts));
  const askDate = options.askDate ?? ((opts) => openDateDialog(doc, opts));
  if (!isObj(store) || ['tasks', 'group', 'updateItem', 'rescheduleItem', 'deleteItems', 'duplicateItem', 'moveItem', 'swapItems'].some((n) => typeof store[n] !== 'function')) {
    throw typeError('createActions', 'store must be a store');
  }
  if (typeof lookup !== 'function') throw typeError('createActions', 'lookup must be a function');
  if (typeof ask !== 'function') throw typeError('createActions', 'ask must be a function');
  if (typeof askDate !== 'function') throw typeError('createActions', 'askDate must be a function');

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
  function report(result, action, title, undo = null, other = undefined) {
    let t;
    try {
      t = resultText(action, result, title, other);
    } catch (err) {
      throwLater(err);
      return;
    }
    if (t === null) return;
    const toastAction = t.undo && undo !== null ? { label: WORDS.undo, run: undoRunner(undo.name, undo.fn), undo: true } : null;
    showText(t.text, t.kind, toastAction);
  }

  /** Run one store call and report it; a call that throws (a wiring mistake) is thrown again from a timer and gives null. */
  async function perform(call, action, titleOf, undo, otherOf = undefined) {
    let result;
    try {
      result = await call();
    } catch (err) {
      throwLater(err);
      return null;
    }
    report(result, action, titleOf(result), undo === null ? null : undo(result), otherOf === undefined ? undefined : otherOf(result));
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

  /** Move to top (`which` 'top') or to bottom of the card of `key`; see the header for the checks made at the click. */
  function moveTo(key, which) {
    const item = found(key);
    if (item === null) return Promise.resolve(null);
    const { view, model } = item;
    if (model.canMove !== true) return Promise.resolve(null); // it left Active since the click: nothing to move, nothing to say
    const top = which === 'top';
    const reason = top ? model.topReason : model.bottomReason;
    if (reason !== null) {
      showText(reason, 'error', null);
      return Promise.resolve(null);
    }
    return perform(
      () => store.moveItem(targetOf(view), top ? { top: true } : { bottom: true }),
      top ? 'moveTop' : 'moveBottom',
      (res) => titleById(res.id),
      (res) => ({ name: 'undoMoves', fn: () => undoMoves(store, [res]) }),
    );
  }

  const moveToTop = (key) => moveTo(key, 'top');
  const moveToBottom = (key) => moveTo(key, 'bottom');

  /** Swap the places of the cards of `key` and `otherKey` (one store write, one Undo); see the header for the order of the checks. */
  function swap(key, otherKey) {
    const a = lookup(key);
    const b = lookup(otherKey);
    if (a === null || a === undefined || b === null || b === undefined) {
      showText(WORDS.missing, 'error', null);
      return Promise.resolve(null);
    }
    if (a.model.canMove !== true) return Promise.resolve(null);
    if (b.model.canMove !== true) {
      showText(WORDS.swapNotActive, 'error', null);
      return Promise.resolve(null);
    }
    const reason = a.model.swapReason ?? b.model.swapReason;
    if (reason !== null) {
      showText(reason, 'error', null);
      return Promise.resolve(null);
    }
    return perform(
      () => store.swapItems(a.view.id, b.view.id),
      'swap',
      (res) => titleById(Array.isArray(res.ids) ? res.ids[0] : undefined),
      (res) => ({ name: 'undoSwap', fn: () => undoSwap(store, res) }),
      (res) => titleById(Array.isArray(res.ids) ? res.ids[1] : undefined),
    );
  }

  /** The swap picker of the card of `key` under `anchor` (its ⇄ or its ⋯): a toggle; null when nothing opens. */
  function openSwap(anchor, key, menuOptions = {}) {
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
    if (model.canMove !== true) return null;
    if (model.swapReason !== null) {
      showText(model.swapReason, 'error', null);
      return null;
    }
    const others = typeof peers === 'function' ? peers(key) : [];
    const items = [
      { heading: WORDS.swapHeading },
      ...others.map((p) => ({
        label: p.model.title,
        hint: WORDS.swapHint(p.position, p.model.kind === 'event'),
        disabled: p.model.swapReason !== null,
        reason: p.model.swapReason ?? undefined,
        onSelect: () => { swap(key, p.key); },
      })),
    ];
    const menu = openMenu(doc, anchor, items, { focus: menuOptions.focus === 'last' ? 'last' : 'first', label: WORDS.swapMenu(model.title) });
    if (onMenu !== undefined) onMenu(menu);
    return menu;
  }

  // ---------- another day (v1.5.2) ----------
  /** The keys whose `reschedule` has not settled. */
  const pendingDates = new Set();

  /** What the calendar asks before a drag starts, and `from`: the item's date now ('' for none, or when it is gone). */
  function rescheduleCheck(key) {
    const item = lookup(key);
    const gone = item === null || item === undefined;
    const reason = pendingDates.has(key) ? WORDS.datePending : gone ? WORDS.missing : item.dateReason;
    return Object.freeze({ reason, from: gone ? '' : item.view.due });
  }

  /** Move the item of the card of `key` from `from` to `to`; see the header for the order of the checks. */
  async function reschedule(key, { from, to }) {
    if (to === from) return null; // nothing was asked for
    if (pendingDates.has(key)) {
      showText(WORDS.datePending, 'error', null);
      return null;
    }
    const item = found(key);
    if (item === null) return null;
    if (item.dateReason !== null) {
      showText(item.dateReason, 'error', null);
      return null;
    }
    const { view } = item;
    if (to === view.due) return null; // it is there already
    pendingDates.add(key);
    try {
      return await perform(
        () => store.rescheduleItem(view.id, { from, to }),
        'reschedule',
        (res) => titleById(res.id),
        (res) => ({ name: 'undoUpdates', fn: () => undoUpdates(store, [res], { unique: true }) }),
        () => dateText(to, localDate(Date.now())),
      );
    } finally {
      pendingDates.delete(key);
    }
  }

  /** Move to date… of the card of `key`: the checks at the choice, the dialog, then `reschedule` from the date the dialog opened with. */
  async function moveToDate(key) {
    const item = found(key);
    if (item === null) return null;
    if (item.model.canMove !== true) return null; // it left Active since the menu opened: nothing to say
    const reason = pendingDates.has(key) ? WORDS.datePending : item.dateReason;
    if (reason !== null) {
      showText(reason, 'error', null);
      return null;
    }
    const { due } = item.view;
    let to;
    try {
      to = await askDate({ title: item.model.title, due }, key);
    } catch (err) {
      throwLater(err);
      return null;
    }
    return to === null ? null : reschedule(key, { from: due, to });
  }

  /** The card's ⋯ menu (F3's itemMenu; a live card's starts with v1.4.2's Move to top, Move to bottom and Swap with…, then v1.5.2's Move to date…). Opens, or closes when it is already open for this anchor. */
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
    const moves = model.canMove !== true ? [] : [
      { label: WORDS.menuMoveTop, disabled: model.topReason !== null, reason: model.topReason ?? undefined, onSelect: () => { moveToTop(key); } },
      { label: WORDS.menuMoveBottom, disabled: model.bottomReason !== null, reason: model.bottomReason ?? undefined, onSelect: () => { moveToBottom(key); } },
      { label: WORDS.menuSwap, disabled: model.swapReason !== null, reason: model.swapReason ?? undefined, onSelect: () => { openSwap(anchor, key, { focus: 'first' }); } },
      { label: WORDS.menuMoveDate, disabled: item.dateReason !== null, reason: item.dateReason ?? undefined, onSelect: () => { moveToDate(key); } },
      '-',
    ];
    // v1.4.4: the swatches and then the saved colors, read at this open; a color in another spelling is the same color
    const color = ITEM_FIELDS.color.valid(model.color) ? hex6(model.color) : null;
    const items = [
      ...moves,
      { label: WORDS.menuDuplicate, disabled: blocked, reason, onSelect: () => { duplicate(key); } },
      { heading: WORDS.menuSetColor },
      ...colorChoices(store.group(KEYS.tiles)).map((c) => ({
        swatch: c.value,
        label: c.label,
        checked: color === hex6(c.value),
        disabled: blocked,
        reason,
        onSelect: () => { setColor(key, c.value); },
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
    const menu = openMenu(doc, anchor, items, { focus: menuOptions.focus === 'last' ? 'last' : 'first' });
    if (onMenu !== undefined) onMenu(menu);
    return menu;
  }

  return Object.freeze({
    complete,
    dismiss,
    restore,
    remove,
    duplicate,
    setColor,
    move,
    moveToTop,
    moveToBottom,
    swap,
    reschedule,
    rescheduleCheck,
    moveToDate,
    openMenu: openCardMenu,
    openSwap,
    report: (result, action, title, undo = null, other = undefined) => report(result, action, title, undo, other),
  });
}
