// src/ui/select-mode.js (v1.4.3, item 11; roadmap sections 4.3, 4.4, 5 and 7; F3's `selmode` and `BULK`): select mode and the bulk bar. It is the one owner of
// `body.selecting`, the bar's `hidden`, ☑ Select's `aria-pressed` (through the shell) and the four bulk actions. The selection itself (ids, anchor, pruning) is the
// list's (list.js); every write is ONE store operation with ONE Undo toast. Nothing here writes storage, calls the store's raw task mutation, passes an inline confirmation, holds a
// snapshot of an item or reads a title.
//
//   const select = createSelectMode(document, { store, list, shell, onSelectMenu });
//   select.toggle(), select.on(), select.off()   ☑ Select, ⋯ > Select items, Esc: `list.setSelecting`; the body class and the bar follow `list.onSelection`
//   select.selecting()                           whether select mode is on
//   select.refresh()                             draw the bar again now (the page calls it when a fact it shows may have changed)
//   select.destroy()                             ends every subscription and observer; later calls do nothing
//
// `store` must have `updateItems`, `moveItems`, `removeItems`, `state` and `on`; `list` the selection API of list.js; `shell` `setSelectPressed`; the page holds every id of
// the bar (a TypeError naming the first missing one). `onSelectMenu(menu)` (optional) is called with every menu this module opens (the Move and Set color menus).
// Test seams: `options.ask` (the Delete question), `options.menu(anchor, items, opts)` and `options.toast(opts)` replace `confirmDialog`, `openMenu` and `showToast`.
//
// **Leaving** gives the focus back where a person was working (WCAG 2.4.3): from a card's box to that card's control (`list.focusCardControl(key)`, the key not the id: its checkbox, else
// Edit, else ⋯), from inside the bar (Cancel, Esc there) to ☑ Select, else it stays. **The bar's room:** one `ResizeObserver` on the bar (also read after each redraw) sets
// `--bulk-room` (the bar's height + 32 px) on `document.documentElement` with `style.setProperty`; leaving removes it.
// **The bar** redraws on `list.onSelection`, on the store's `state` and `change` events and, while select mode is on, after any `input`, `change` or `click` of the page
// (the search bar's query, sort and type change what Move may do and the list tells nobody): the count's `<b>`, `#bulk-note` (shown while events and tasks are both
// selected; Complete's `aria-describedby`), and each button's `bulkReasons` (`aria-disabled`, `title`, `aria-describedby` a hidden reason node). A click on a disabled
// button shows its reason as an error toast and writes nothing, unless an Undo toast of this module is open (see below).
// **When the ids are read:** Complete at its click; Move and Set color at the menu item's choice, never at the menu's open; Delete again after the question. Draws (and so the
// pruning) go on under a menu or the question, so the ids may be `[]`: nothing is sent to the store and the toast is `bulkNoneLeft` (no Undo), the selection stays as it is.
// One in-flight flag covers every action (a second click while one runs does nothing) and is released in a `finally`.
// **The Undo guard (one toast at a time):** the handle of the last bulk result that has an Undo is kept until its `closed` settles; while it is open a click on a disabled
// button, and (through `list.setReasonGate`) a blocked box or card, shows no toast, so a double-click on ✓ Complete, or a second press on Delete after the selection
// emptied, never ends the Undo of the write before it. A real action replaces it.
// **Complete and Delete clear the selection after a written result; Move and Set color keep it** (so they can be chained). Bulk Delete asks first (Keep has the focus).

import { KEYS } from '../core/schema.js';
import { undoMoves, undoRemoval, undoUpdates } from '../core/undo.js';
import { confirmDialog } from './dialogs.js';
import { closeMenu, isMenuOpen, openMenu } from './menus.js';
import { showToast } from './toasts.js';
import { WORDS, bulkReasons, bulkText, bulkUndoText, storeReason } from './list-model.js';
import { colorChoices } from './tile-model.js';

const typeError = (what) => new TypeError(`createSelectMode: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const hasFns = (v, names) => isObj(v) && names.every((n) => typeof v[n] === 'function');
const throwLater = (err) => setTimeout(() => { throw err; }, 0);

const BAR_IDS = Object.freeze([
  'bulk-bar', 'bulk-count', 'bulk-complete', 'bulk-move', 'bulk-color', 'bulk-delete', 'bulk-note', 'bulk-cancel', 'select-button',
]);
const ROOM_PX = 32;

export function createSelectMode(doc, options = {}) {
  if (!isObj(doc) || typeof doc.getElementById !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const { store, list, shell, onSelectMenu } = options;
  for (const name of ['updateItems', 'moveItems', 'removeItems', 'state', 'on', 'group']) {
    if (!isObj(store) || typeof store[name] !== 'function') throw typeError(`store must have ${name}`);
  }
  for (const name of ['setSelecting', 'selecting', 'selection', 'clearSelection', 'onSelection', 'setReasonGate', 'focusCardControl', 'state']) {
    if (!isObj(list) || typeof list[name] !== 'function') throw typeError(`list must have ${name}`);
  }
  if (!hasFns(shell, ['setSelectPressed'])) throw typeError('shell must have setSelectPressed');
  if (onSelectMenu !== undefined && typeof onSelectMenu !== 'function') throw typeError('onSelectMenu must be a function');
  for (const seam of ['ask', 'menu', 'toast']) {
    if (options[seam] !== undefined && typeof options[seam] !== 'function') throw typeError(`${seam} must be a function`);
  }
  const els = {};
  for (const id of BAR_IDS) {
    const el = doc.getElementById(id);
    if (el === null || el === undefined) throw typeError(`the page has no #${id}`);
    els[id] = el;
  }
  const bar = els['bulk-bar'];
  const body = doc.body;
  const root = doc.documentElement;
  const win = doc.defaultView;
  if (!isObj(body) || !isObj(body.classList)) throw typeError('the page has no body');

  const ask = options.ask ?? ((opts) => confirmDialog(doc, opts));
  const menu = options.menu ?? ((anchor, items, opts) => openMenu(doc, anchor, items, opts));
  const toast = options.toast ?? ((opts) => showToast(doc, opts));

  // The reason nodes: hidden spans of the bar, each button's `aria-describedby` when it refuses.
  const reasonNodes = {};
  for (const name of ['complete', 'move', 'color', 'delete']) {
    const node = doc.createElement('span');
    node.id = `bulk-reason-${name}`;
    node.hidden = true;
    bar.append(node);
    reasonNodes[name] = node;
  }
  const countB = els['bulk-count'].children?.[0];
  if (!isObj(countB)) throw typeError('#bulk-count must hold a <b> for the number');
  const buttons = { complete: els['bulk-complete'], move: els['bulk-move'], color: els['bulk-color'], delete: els['bulk-delete'] };

  let destroyed = false;
  let active = false; // what the page shows now: body class, bar, listeners, observer
  let busy = false;
  let undoHandle = null; // the toast of the last bulk result that has an Undo, while it is open
  let observer = null;
  let refreshTimer = null;
  const offs = [];

  /** Set an attribute only when its value changes; `null` removes it. */
  function attr(el, name, value) {
    if (value === null) {
      if (el.getAttribute(name) !== null) el.removeAttribute(name);
    } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  const reasonsOf = (sel) => {
    const ls = list.state();
    return bulkReasons({
      count: sel.ids.length,
      events: sel.events,
      tasks: sel.tasks,
      inline: sel.inline,
      live: sel.live,
      storeReason: storeReason(store.state()),
      query: ls.query,
      sort: ls.sort,
      type: ls.type,
    });
  };

  const showText = (text, kind) => toast({ text, kind, action: null });

  // ---------- the bar ----------
  function measure() {
    if (!active || observer === null) return;
    const height = typeof bar.getBoundingClientRect === 'function' ? bar.getBoundingClientRect().height : 0;
    if (Number.isFinite(height) && height > 0) root.style.setProperty('--bulk-room', `${Math.ceil(height + ROOM_PX)}px`);
  }

  function draw() {
    if (destroyed || !active) return;
    const sel = list.selection();
    const reasons = reasonsOf(sel);
    const text = String(sel.ids.length);
    if (countB.textContent !== text) countB.textContent = text;
    const note = sel.events > 0 && sel.tasks > 0;
    if (els['bulk-note'].hidden === note) els['bulk-note'].hidden = !note;
    for (const name of ['complete', 'move', 'color', 'delete']) {
      const button = buttons[name];
      const reason = reasons[name];
      const node = reasonNodes[name];
      if (reason === null) {
        attr(button, 'aria-disabled', null);
        attr(button, 'title', null);
        if (node.textContent !== '') node.textContent = '';
        attr(button, 'aria-describedby', name === 'complete' && note ? 'bulk-note' : null);
      } else {
        attr(button, 'aria-disabled', 'true');
        attr(button, 'title', reason);
        if (node.textContent !== reason) node.textContent = reason;
        attr(button, 'aria-describedby', node.id);
      }
    }
    measure();
  }

  const refresh = () => {
    refreshTimer = null;
    draw();
  };
  const scheduleRefresh = () => {
    if (refreshTimer === null) refreshTimer = setTimeout(refresh, 0);
  };

  /** What the page shows follows the list's mode (see the header). */
  function sync() {
    if (destroyed) return;
    const on = list.selecting();
    if (on !== active) {
      active = on;
      body.classList.toggle('selecting', on);
      bar.hidden = !on;
      shell.setSelectPressed(on);
      if (on) {
        for (const type of ['input', 'change', 'click']) {
          doc.addEventListener(type, scheduleRefresh);
          offs.push(() => doc.removeEventListener(type, scheduleRefresh));
        }
        const RO = win?.ResizeObserver;
        if (typeof RO === 'function') {
          observer = new RO(() => measure());
          observer.observe(bar);
        } else {
          observer = { disconnect() {} };
        }
      } else {
        while (offs.length > 0) offs.pop()();
        if (refreshTimer !== null) {
          clearTimeout(refreshTimer);
          refreshTimer = null;
        }
        if (observer !== null) observer.disconnect();
        observer = null;
        root.style.removeProperty('--bulk-room');
      }
    }
    draw();
  }

  // ---------- on, off ----------
  const insideBar = (el) => isObj(el) && (el === bar || (typeof bar.contains === 'function' && bar.contains(el)));

  /** The key of the card whose selection box holds the focus, or null. */
  function boxKeyOf(el) {
    if (!isObj(el) || typeof el.closest !== 'function' || el.closest('.selbox') === null) return null;
    const li = el.closest('li');
    const key = li === null || li === undefined ? null : li.getAttribute('data-key');
    return typeof key === 'string' && key !== '' ? key : null;
  }

  function on() {
    if (destroyed || list.selecting()) return;
    list.setSelecting(true);
  }

  function off() {
    if (destroyed || !list.selecting()) return;
    const focused = doc.activeElement;
    const fromBar = insideBar(focused);
    const key = fromBar ? null : boxKeyOf(focused);
    list.setSelecting(false);
    if (fromBar) els['select-button'].focus();
    else if (key !== null) list.focusCardControl(key);
  }

  const toggle = () => (list.selecting() ? off() : on());

  // ---------- the actions ----------
  /** Run `fn` under the one in-flight flag; a rejection is thrown again from a timer, the flag is released in a `finally`. */
  async function act(fn) {
    if (busy || destroyed) return;
    busy = true;
    try {
      await fn();
    } catch (err) {
      throwLater(err);
    } finally {
      busy = false;
    }
  }

  /** A refused click: the reason as an error toast, unless an Undo toast of ours is open (it must not end). */
  function refuse(reason) {
    if (undoHandle !== null) return;
    showText(reason, 'error');
  }

  /** The Undo of a bulk result: it catches its own rejection and throws it again from a timer; its own result's text is `bulkUndoText`. */
  function undoRunner(name, fn) {
    return async () => {
      try {
        const t = bulkUndoText(name, await fn());
        if (t !== null) showText(t.text, t.kind);
      } catch (err) {
        throwLater(err);
      }
    };
  }

  /** Show the toast of a bulk result; `undo` is `{ name, fn }` for its Undo. The toast with an Undo is remembered until it closes (the Undo guard). */
  function report(action, result, undo) {
    let t;
    try {
      t = bulkText(action, result);
    } catch (err) {
      throwLater(err);
      return;
    }
    const withUndo = t.undo && undo !== null;
    const handle = toast({
      text: t.text,
      kind: t.kind,
      action: withUndo ? { label: WORDS.undo, run: undoRunner(undo.name, undo.fn), undo: true } : null,
    });
    undoHandle = null;
    if (withUndo && isObj(handle)) {
      undoHandle = handle;
      Promise.resolve(handle.closed).then(() => {
        if (undoHandle === handle) undoHandle = null;
      });
    }
  }

  const noneLeft = () => {
    showText(WORDS.bulkNoneLeft, 'info');
  };

  const updateUndo = (res) => ({ name: 'undoUpdates', fn: () => undoUpdates(store, res.results) });

  function complete() {
    return act(async () => {
      const sel = list.selection();
      const reason = reasonsOf(sel).complete;
      if (reason !== null) return refuse(reason); // an empty selection is `selectFirst`: nothing is sent
      const res = await store.updateItems(sel.ids, { completed: true });
      report('bulkComplete', res, updateUndo(res));
      if (res.status === 'written') list.clearSelection();
      return undefined;
    });
  }

  /** Move to the top or the bottom of Active (`which`): the ids are read now, at the menu's choice. */
  function moveTo(which) {
    return act(async () => {
      const sel = list.selection();
      if (sel.ids.length === 0) return noneLeft(); // pruned under the open menu: nothing is sent
      const reason = reasonsOf(sel).move;
      if (reason !== null) return refuse(reason);
      const ids = sel.ids;
      const top = which === 'top';
      const res = await store.moveItems(ids, top ? { top: true } : { bottom: true });
      report(top ? 'bulkTop' : 'bulkBottom', res, { name: 'undoMoves', fn: () => undoMoves(store, res.results) });
      return undefined;
    });
  }

  function setColor(color) {
    return act(async () => {
      const ids = list.selection().ids;
      if (ids.length === 0) return noneLeft();
      const res = await store.updateItems(ids, { color });
      report('bulkColor', res, updateUndo(res));
      return undefined;
    });
  }

  function remove() {
    return act(async () => {
      const first = list.selection();
      const reason = reasonsOf(first).delete;
      if (reason !== null) return refuse(reason);
      const yes = await ask({
        title: WORDS.bulkDeleteTitle(first.ids.length - first.inline),
        text: WORDS.bulkDeleteText(first.inline),
        confirmLabel: WORDS.bulkDeleteConfirm,
        cancelLabel: WORDS.bulkDeleteCancel,
        danger: true,
      });
      if (yes !== true) return undefined;
      const ids = list.selection().ids; // read again: draws went on under the question
      if (ids.length === 0) return noneLeft();
      const res = await store.removeItems(ids);
      report('bulkDelete', res, { name: 'undoRemoval', fn: () => undoRemoval(store, res.removed) });
      if (res.status === 'written') list.clearSelection();
      return undefined;
    });
  }

  /** Open one of the bar's two menus under its button (a toggle), or show why it can't. */
  function openBarMenu(name, anchor, heading, items) {
    if (busy || destroyed) return;
    if (isMenuOpen(anchor)) {
      closeMenu();
      return;
    }
    const sel = list.selection();
    const reason = reasonsOf(sel)[name];
    if (reason !== null) {
      refuse(reason);
      return;
    }
    const handle = menu(anchor, [{ heading: heading(sel.ids.length) }, ...items], { focus: 'first', label: heading(sel.ids.length) });
    if (onSelectMenu !== undefined && isObj(handle)) onSelectMenu(handle);
  }

  const onMove = () => openBarMenu('move', buttons.move, WORDS.bulkMoveMenu, [
    { label: WORDS.bulkToTop, onSelect: () => { moveTo('top'); } },
    { label: WORDS.bulkToBottom, onSelect: () => { moveTo('bottom'); } },
  ]);
  // v1.4.4: the swatches and then the saved colors, read at this open
  const onColor = () => openBarMenu('color', buttons.color, WORDS.bulkColorMenu, colorChoices(store.group(KEYS.tiles)).map((c) => ({
    swatch: c.value,
    label: c.label,
    onSelect: () => { setColor(c.value); },
  })));

  // ---------- wiring ----------
  const listen = (el, type, fn) => {
    el.addEventListener(type, fn);
    return () => el.removeEventListener(type, fn);
  };
  const wired = [
    listen(buttons.complete, 'click', () => { complete(); }),
    listen(buttons.move, 'click', onMove),
    listen(buttons.color, 'click', onColor),
    listen(buttons.delete, 'click', () => { remove(); }),
    listen(els['bulk-cancel'], 'click', off),
  ];
  const stopSelection = list.onSelection(sync);
  const stopStore = [store.on('state', () => draw()), store.on('change', () => draw())];
  list.setReasonGate(() => undoHandle !== null);
  sync();

  return Object.freeze({
    toggle,
    on,
    off,
    selecting: () => list.selecting(),
    refresh: draw,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const fn of wired) fn();
      stopSelection();
      for (const fn of stopStore) if (typeof fn === 'function') fn();
      list.setReasonGate(null);
      while (offs.length > 0) offs.pop()();
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      if (observer !== null) observer.disconnect();
      observer = null;
    },
  });
}
