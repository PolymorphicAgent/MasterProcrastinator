// src/ui/list.js (v1.3.6, items 12, 13, 18, 19 and 22; v1.3.7, items 15 and 16; v1.4.0, items 10 and 11; v1.4.2, item 9's facts; v1.4.3, items 8 and 10; roadmap sections 4.4, 5 and 7): the new app's list. It draws the store's views as F3's cards into `#list`:
// the Active section (a `ul` of cards, the Active empty text), the Completed accordion and, from v1.4.0, the Past & dismissed events accordion (each a `details.b-acc`),
// filtered and sorted by the search bar, and is the one place that decides WHEN a draw may happen.
//
//   const list = createList(document, { store, files, sort, filter, raster, onExport, onClock, onDrawn });   // `files` is a blob cache (src/core/blobs.js), `sort` a sort control and `filter` the type filter's (src/ui/sort.js), `raster` the rasterizer (src/ui/raster.js) the task dialog's own blob cache uses
//   list.state()          frozen { query, sort, sortStored, type, searchOpen, deferred, selecting, selected: [ids], active: [keys], completed: [keys], past: [keys] }
//   list.openSearch(focus, opener)  'search', 'type' or 'sort': opens the search bar and focuses its field or one of its selects; `opener` (v1.4.3, optional) is the
//                            element that opened it (the toolbar's Search button): the bar's Close gives the focus back to it
//   list.openItem(key, onClosed)  (v1.5.0, item 4) opens the task dialog for the item of the card key `key` (`cardKeys` over the whole list), shown or not, from the FRESH
//                            views, as Edit does but without its focus step; `onClosed` (optional) runs when the dialog that this call opened has closed (the calendar's chips)
//   list.openNew({ kind, today })  opens the task dialog in New mode (＋ New and `N`, or ＋ Event with `kind: 'event'` and today's date) with this list's `report`; returns its handle
//   list.rescheduleCheck(key)    (v1.5.2, item 3) frozen { reason, from }: why the item of `key` can't be moved to another day now (gone: `missing`; a move not settled
//                            yet: `datePending`), else null, and its date; the calendar asks it as a drag starts
//   list.reschedule(key, { from, to })  (v1.5.2) actions.js' `reschedule`, the calendar's one write: resolves the store's result or null; never rejects
//   list.setSelecting(on) select mode (v1.4.3, item 10): on or off; either way the selection and the anchor are emptied and a draw follows (held back during a drag like any draw)
//   list.selecting()      whether select mode is on
//   list.selection()      frozen { on, ids, tasks, events, inline, live }: the selected ids in the order of the FRESH views, how many of them are tasks and events (`view.kind`), hold inline
//                         data (`holdsInline`) and are live (not completed, not past at the list clock's `now`); only what is shown counts (see the pruning rule below); off: no ids, zeros
//   list.clearSelection() empties the selection (select mode stays on) and the anchor
//   list.onSelection(fn)  `fn()` is called after every change of the mode or the selection, a prune included; returns `off`
//   list.setReasonGate(fn)  while `fn()` is true, a blocked control's `onBlocked` shows no toast (select mode's Undo guard: a refusal never ends the Undo before it); `null` removes the gate
//   list.focusCardControl(key)  gives the focus to the control of the card with the key `key` (`li[data-key]`, `cardKeys`) the focus rule would (`controlOrNearest(li, 'chk')`: a task's checkbox, else Edit, else ⋯; in select mode its box);
//                         true when the control took the focus, false when there is no such card or the control can't (a closed accordion)
//   list.destroy()        ends every subscription, timer and listener; later calls do nothing
//   `onExport` (v1.3.8, item 21, optional): the page's one exporter; with it the inline Delete question gains an Export button (actions.js); absent: no button.
//   `created` (v1.4.1, item 7, optional): the "Show date created" control (src/ui/sort.js's `createCreatedControl`: `state`, `change`, `onChange`); `state().on` is the card model's `showCreated`,
//                      a change redraws (held back by a drag as any redraw); absent: off. `holdMs` (optional): a function returning the ms a task just checked off stays in Active (absent: 0).
//   `onClock` (v1.4.0, item 10, optional): called when the clock wakes the list (a local midnight, the end of an event, the page becoming visible), so the page can redraw what shows counts.
//   `onDrawn` (v1.5.3, item 5, optional): called last in each draw of the list, a failed one too (its own error is thrown again from a timer), and never for a draw held back by a drag; the
//                      rail draws from it.
//
// It subscribes to the store itself: a `change` of `tasks` whose `tasks().views` is a new array, and every `state` event that changes what a card shows
// (a store state's phase, read-only reason, files, inline move or pending foreign write), redraw; `busy` is `aria-busy` and the class `busy` on `#list` at once.
// A draw is KEYED (`cardKeys`): an unchanged model keeps its element, a changed one is `updateCard`ed, new ones are built, gone ones removed and elements
// moved only when out of order (a longest increasing run stays put); under an `@` key (a task without an id) a model that differs is a new card. The
// keys live in a `Map`: no plain object is keyed by an id or a key and no selector is built from one. A draw never writes and never throws (its error is
// thrown again from a timer). **While the list's own drag is on (its engine's `state()` is `dragging`; v1.5.2: not another engine's, such as the calendar's), or a
// drop's move has not settled, nothing is drawn**: the change, a sort or query change, the
// search bar's open on a followed sort change and the day change are recorded and drawn once, after the move settles or at the drag's end.
// **The focus rule:** when the focused element was inside a card that left its section in a draw, the focus goes to the same control of the card that took its
// place (`focusAfter`: the next card, else the previous), else to `#list`; the focus inside a card's open menu counts as that card's ⋯. A card that stays keeps the focus wherever it is (a link, a pill, its menu).
// A card menu whose anchor is removed is closed.
// **Move to date…** (v1.5.2): the ⋯ menu's entry (actions.js). Its dialog closes before the write, so the focus is back on ⋯ and the focus rule keeps it there; when
// the ⋯ it came from is gone as the dialog closes (another tab removed or rebuilt the card), the focus goes to the card's ⋯, else to `#list`.
// **Edit** (v1.3.7): a card's Edit button looks the card up in the FRESH views and opens the task dialog (src/ui/dialog-task.js) with `editReason`; a card removed
// while its dialog is open leaves the dialog alone, and when the dialog closes the focus goes to the Edit button it came from if that is still in the page, else `#list`.
// **Files:** each draw opens a new blob-cache scope, asks it for every file the cards show, THEN closes the previous draw's scope.
// **Past is derived, never stored (v1.4.0):** a draw reads `Date.now()` once; `arrange` puts an event in Past when `isPastEvent(view, now)` (dismissed or over). **The clock** is
// the list's time-of-day timer (the holds have their own, item 7): after every draw it is set to the earlier of the next local midnight, the smallest end (`eventEndInstant`) of an event that ends after `now` and (v1.4.1) the smallest due instant (`instantOf`) of
// a timed task that is not completed and lies after `now`, plus a
// second (so no delay passes 25 hours and none needs a cap); it wakes, draws, calls `onClock` and re-arms; the page becoming visible does the same (a page that slept past an end
// catches up). Nothing on the clock reads or writes storage. **The type filter** (`events` hides the Completed section, `tasks` the Past section; the counts stay unfiltered).
// **The hold (v1.4.1, item 7; R4):** a checkbox click that checks a task, when `holdMs()` > 0, holds the card's key BEFORE `actions.complete` runs (the store's change can draw first) with a
// timer; each draw passes `arrange` a `hold` over the held views, `held: true` in their `cardModel` context and toggles `completing` on their `li`. A held card is a normal completed card
// (checked, `.done`, its handle kept until the move; its Active due label kept and no `completed` line until then, so nothing of the card moves: FX11-1); a held view that is no longer completed or no longer there (Undo, another tab, a refused write) drops its hold; at the timer the hold ends
// and the draw moves the card to Completed. Only a check-off made in this tab is held. `destroy()` clears the timers. The write is never delayed.
// **Drag:** one `createPointerDrag` engine on the Active `ul`; a drop moves the card element at once and calls `moveItem`; a drop is checked again
// (`dragReason`) on the fresh views, the live query and the live sort, and a source another tab deleted is `missing`.
//
// **The move facts (v1.4.2, items 8 and 9):** one helper (`arrangeFresh`) arranges the FRESH views with the live query, sort, type and holds and runs `moveFacts` over the
// Active section; the draw, `lookup` and `peers` all read it, so a card's bar, its ⋯ menu and the actions agree. Each live Active card's `cardModel` gets its entry as
// `move`; `lookup(key)` gives the same model; `peers(key)` gives the swap picker the other live cards, each with its 1-based `position` in the arranged section. The Active
// `ul` has the class `lines` while any card has an insert line. `swapItems` is a required store function. The actions' own `onMenu` records the open menu's element (the
// ⋯ menu's and the picker's) for the focus rule.
//
// **The selection (v1.4.3, item 10)** is a set of string ids held here, never card keys (an id-less card's key is a place, and a twin's `id#2` names the first twin); the mode and the
// anchor (the id of the last card a click selected or deselected) live here too. A card is **selectable** when its view's id is a string no other view holds (`selectReason`); a card
// that holds inline data is selectable (the bulk actions skip it and count it). `onSelect(key, checked, { shift })` looks the card up in the FRESH views (gone or not selectable: nothing
// changes), adds the Shift range of the arranged Active section between the anchor and the card when `shift` and `checked` and both are in Active (it never removes), else adds or
// removes the id; the anchor becomes the id; one draw. **The pruning rule: the selection keeps only the ids of shown, selectable cards** (a card in Active, or in Completed or Past while
// that `details` is open and the type filter does not hide it, under the live search, type and sort): each draw prunes before it builds the models, so another tab's delete, a new twin,
// a search or filter that hides a card and a closed accordion all drop it; closing an accordion draws. `selection()` applies the same rule at the call, so an action never acts on
// an item the person can't see. Each draw's `cardModel` gets `select: { on, selected, reason }`. A toggle changes one card's model: no card is rebuilt or moved. It writes nothing.
//
// It never writes storage and never calls `mutateTasks` (every change is a store operation of actions.js). `options.drag` and `options.ask` are test seams for
// the engine and the inline delete's question, `options.openTask` (default `openTaskDialog`) for the dialog and `options.askDate` (default `openDateDialog`) for
// Move to date…'s.

import { eventEndInstant, instantOf, isDate, isTime, localDate } from '../core/time.js';
import { isPastEvent } from '../core/schema.js';
import { createActions } from './actions.js';
import { openDateDialog } from './dialog-date.js';
import { openTaskDialog, taskDialogState } from './dialog-task.js';
import { buildCard, controlOf, fillFiles, modelOf, updateCard } from './card.js';
import {
  WORDS, arrange, cardKeys, cardModel, dragReason, editReason, focusAfter, insertPlace, moveFacts, repeatReasons, rescheduleReason, sameModel, selectRange, selectReason,
  storeReason,
} from './list-model.js';
import { closeMenu, isMenuOpen } from './menus.js';
import { createPointerDrag, dropPlace } from './pointer-drag.js';
import { msToNextLocalMidnight } from './progress.js';
import { createSearchBar } from './searchbar.js';
import { showToast } from './toasts.js';

const typeError = (what) => new TypeError(`createList: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (err) => setTimeout(() => { throw err; }, 0);
const hasFns = (v, names) => isObj(v) && names.every((n) => typeof v[n] === 'function');

/** For each of `positions` (the current index of an element, or -1), whether it is in a longest strictly increasing run of the non-negative ones. */
export function keepFlags(positions) {
  const n = positions.length;
  const keep = new Array(n).fill(false);
  const tails = []; // indexes into positions: the smallest tail of an increasing run of each length
  const prev = new Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const p = positions[i];
    if (p < 0) continue;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (positions[tails[mid]] < p) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  for (let i = tails.length > 0 ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep[i] = true;
  return keep;
}

export function createList(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function' || typeof doc.getElementById !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const { store, files, sort, filter, raster } = options;
  if (!hasFns(store, ['tasks', 'state', 'on', 'updateItem', 'rescheduleItem', 'deleteItems', 'duplicateItem', 'moveItem', 'swapItems'])) throw typeError('store must be a store');
  if (!hasFns(files, ['scope'])) throw typeError('files must be a blob cache');
  if (!hasFns(sort, ['state', 'change', 'onChange'])) throw typeError('sort must have state, change and onChange');
  if (!hasFns(filter, ['state', 'change', 'onChange'])) throw typeError('filter must have state, change and onChange');
  if (!hasFns(raster, ['svg', 'bitmap'])) throw typeError('raster must have svg and bitmap');
  const openTask = options.openTask ?? openTaskDialog;
  if (typeof openTask !== 'function') throw typeError('openTask must be a function');
  const askDate = options.askDate ?? ((opts) => openDateDialog(doc, opts));
  if (typeof askDate !== 'function') throw typeError('askDate must be a function');
  const drag = options.drag ?? { createPointerDrag, dropPlace };
  if (!hasFns(drag, ['createPointerDrag', 'dropPlace'])) throw typeError('drag must hold the engine');
  if (options.onExport !== undefined && typeof options.onExport !== 'function') throw typeError('onExport must be a function');
  if (options.onClock !== undefined && typeof options.onClock !== 'function') throw typeError('onClock must be a function');
  if (options.onDrawn !== undefined && typeof options.onDrawn !== 'function') throw typeError('onDrawn must be a function');
  const { created, holdMs } = options;
  const reminders = options.reminders ?? null; // v1.8.2: the task dialog's hint and default lead times
  if (reminders !== null && !hasFns(reminders, ['state'])) throw typeError('reminders must be the reminders engine or null');
  if (created !== undefined && !hasFns(created, ['state', 'change', 'onChange'])) throw typeError('created must have state, change and onChange');
  if (holdMs !== undefined && typeof holdMs !== 'function') throw typeError('holdMs must be a function');
  const root = doc.getElementById('list');
  if (root === null) throw typeError('the page has no #list');

  // ---------- the structure ----------
  const activeUl = doc.createElement('ul');
  activeUl.className = 'cards active-cards';
  activeUl.setAttribute('aria-label', WORDS.activeLabel);
  const activeEmpty = doc.createElement('li');
  activeEmpty.className = 'empty';
  activeUl.append(activeEmpty);
  const details = doc.createElement('details');
  details.className = 'b-acc';
  const summary = doc.createElement('summary');
  const completedUl = doc.createElement('ul');
  completedUl.className = 'cards completed-cards';
  completedUl.setAttribute('aria-label', 'Completed tasks');
  const completedEmpty = doc.createElement('li');
  completedEmpty.className = 'empty';
  completedUl.append(completedEmpty);
  details.append(summary, completedUl);
  const pastDetails = doc.createElement('details');
  pastDetails.className = 'b-acc';
  const pastSummary = doc.createElement('summary');
  const pastUl = doc.createElement('ul');
  pastUl.className = 'cards past-cards';
  pastUl.setAttribute('aria-label', WORDS.pastLabel);
  const pastEmpty = doc.createElement('li');
  pastEmpty.className = 'empty';
  pastUl.append(pastEmpty);
  pastDetails.append(pastSummary, pastUl);
  root.append(activeUl, details, pastDetails);
  const SECTIONS = ['active', 'completed', 'past'];
  const ulOf = (section) => (section === 'active' ? activeUl : section === 'completed' ? completedUl : pastUl);

  // ---------- what the list holds ----------
  /** key -> { li, section }: the cards in the page. */
  const cards = new Map();
  const cardEls = new WeakSet();
  let query = '';
  let gen = 0;
  let scope = null;
  let deferred = false;
  let movePending = 0;
  let destroyed = false;
  let lastViews = null;
  let lastSignature = '';
  let completedCount = -1;
  let pastCount = -1;
  let clockTimer = null;
  let menuEl = null;
  /** key -> { timer, seen }: the cards of tasks checked off in this tab, kept in Active for `holdMs()` ms; `seen` is true once a draw has shown the view completed. */
  const holds = new Map();
  /** v1.4.3: select mode, the selected ids, the anchor, the listeners of `onSelection` and the reason gate. */
  let selectingOn = false;
  const selected = new Set();
  let anchor = null;
  const selListeners = new Set();
  let reasonGate = null;

  /** `aria-busy` and the class `busy` on `#list` while the store waits for the lock (the result's toast says the rest). */
  function applyBusyState(state) {
    if (state.busy === true) {
      root.setAttribute('aria-busy', 'true');
      root.classList.add('busy');
    } else {
      root.removeAttribute('aria-busy');
      root.classList.remove('busy');
    }
  }

  /** The list's one engine (made below; the draws before it can't be in a drag). */
  let engine = null;
  // Its own drag only: a drag of the calendar's engine would hold back the hidden list's draws, and nothing would release them.
  const busyDrag = () => (engine !== null && engine.state() === 'dragging') || movePending > 0;
  const stateOf = () => store.state();

  /** What a card model needs now: the clock is read here, once per call (a draw's `now` and `today` are one instant). */
  function context() {
    const state = stateOf();
    const now = Date.now();
    return {
      today: localDate(now), now, moving: isObj(state.inline) && state.inline.moving === true, blocked: storeReason(state), files: state.files === 'available', showCreated: created !== undefined && created.state().on === true,
    };
  }

  /**
   * v1.4.2 (item 9): the arranged sections of `views` and the move facts of their Active cards, from the live query, sort, type and holds. One helper serves the draw,
   * `lookup` and `peers`, so the bar, the menu and the actions read the same facts. `moveOf` maps an Active view to its `moveFacts` entry (null: completed, held or past).
   */
  function arrangeFresh(views, keyOf, base) {
    const q = query;
    const sortName = sort.state().sort;
    const type = filter.state().type;
    const arranged = arrange(views, { query: q, sort: sortName, type, now: base.now, hold: holds.size === 0 ? undefined : (view) => holds.has(keyOf.get(view)) });
    const facts = moveFacts(arranged.active, views, { query: q, sort: sortName, type, state: stateOf(), now: base.now });
    const moveOf = new Map(arranged.active.map((view, i) => [view, facts[i]]));
    return { arranged, moveOf, type };
  }

  /** The FRESH views with what a card model needs: keys, the clock, the arranged sections and the move facts (read-only; `holds` are not touched). */
  function freshState() {
    const views = store.tasks().views;
    const keys = cardKeys(views);
    const keyOf = new Map(views.map((v, i) => [v, keys[i]]));
    const base = context();
    return { views, keys, keyOf, base, ...arrangeFresh(views, keyOf, base) };
  }

  /**
   * `{ view, model, dateReason }` of a card key from the FRESH views, or null; the model carries Delete's `repeat` reason (the card itself does not show it) and, for a
   * live Active card, the move facts. `dateReason` (v1.5.2) is why the item's date can't be changed, or null.
   */
  function lookup(key) {
    const fresh = freshState();
    const at = fresh.keys.indexOf(key);
    if (at < 0) return null;
    const view = fresh.views[at];
    return {
      view,
      model: cardModel(view, { ...fresh.base, key, repeat: repeatReasons(fresh.views)[at], move: fresh.moveOf.get(view) ?? null }),
      dateReason: rescheduleReason(view, { views: fresh.views, state: stateOf() }),
    };
  }

  /** The other live cards of the fresh Active section, `[{ key, view, model, position }]` (`position`: 1-based in the arranged section), for the swap picker. */
  function peers(key) {
    const fresh = freshState();
    const repeats = repeatReasons(fresh.views);
    const at = new Map(fresh.views.map((v, i) => [v, i]));
    const out = [];
    fresh.arranged.active.forEach((view, i) => {
      const k = fresh.keyOf.get(view);
      const move = fresh.moveOf.get(view);
      if (k === key || move === null || move === undefined) return;
      out.push({ key: k, view, model: cardModel(view, { ...fresh.base, key: k, repeat: repeats[at.get(view)], move }), position: i + 1 });
    });
    return out;
  }

  /** The draw's `Map` of id counts over the views that are objects with a string id (what `selectReason` and the shown set read). */
  function idCounts(views) {
    const counts = new Map();
    for (const v of views) if (isObj(v) && typeof v.id === 'string') counts.set(v.id, (counts.get(v.id) ?? 0) + 1);
    return counts;
  }

  /** The ids of the selectable cards that are shown: Active; Completed while its `details` is open and the type filter keeps it; Past likewise (`type` is the live filter's). */
  function shownIds(arranged, counts, type) {
    const out = new Set();
    const add = (views) => {
      for (const v of views) if (isObj(v) && typeof v.id === 'string' && counts.get(v.id) === 1) out.add(v.id);
    };
    add(arranged.active);
    if (type !== 'events' && details.open === true) add(arranged.completed);
    if (type !== 'tasks' && pastDetails.open === true) add(arranged.past);
    return out;
  }

  function notifySelection() {
    for (const fn of [...selListeners]) {
      try {
        fn();
      } catch (err) {
        throwLater(err);
      }
    }
  }

  /** Move to date…'s dialog, and the focus when the ⋯ it was opened from is gone as it closes (see the header). A list destroyed meanwhile writes nothing. */
  async function askDateOf(opts, key) {
    const to = await askDate(opts);
    if (destroyed) return null;
    if (doc.activeElement === null || doc.activeElement === doc.body) {
      const entry = cards.get(key);
      const more = entry === undefined ? null : controlOf(entry.li, 'more');
      if (more !== null) more.focus();
      if (more === null || doc.activeElement !== more) root.focus();
    }
    return to;
  }

  const actions = createActions(doc, {
    store, lookup, peers, ask: options.ask, askDate: askDateOf, onExport: options.onExport, onMenu: (menu) => { menuEl = menu.element; },
  });

  const toast = (text) => showToast(doc, { text, kind: 'error' });

  /** End the hold of `key` (its timer too); true when there was one. */
  function dropHold(key) {
    if (!holds.has(key)) return false;
    clearTimeout(holds.get(key).timer);
    holds.delete(key);
    return true;
  }

  /** Hold the card of `key` for `ms`: the timer ends it and draws (the card moves to Completed). */
  function startHold(key, ms) {
    dropHold(key);
    const hold = { timer: null, seen: false };
    hold.timer = setTimeout(() => {
      holds.delete(key);
      request();
    }, ms);
    holds.set(key, hold);
  }

  const handlers = {
    onToggle(key, checked, input) {
      // The hold starts before the write: the store's change can draw before the action resolves, and that draw must already keep the card in place.
      if (checked === true) {
        const ms = holdMs === undefined ? 0 : holdMs();
        if (Number.isFinite(ms) && ms > 0) startHold(key, ms);
      }
      actions.complete(key, checked).then(() => {
        // A write that did not complete the task (a refusal, a failure, another card of a repeated id) ends the hold at once.
        const held = holds.has(key) ? cards.get(key) : undefined;
        if (holds.has(key) && (held === undefined || !modelOf(held.li).completed)) {
          dropHold(key);
          request();
        }
        // The browser already toggled the box. A refusal or a failure emits no change, and a card of a repeated id completes the FIRST item, so its own
        // model does not change either: after any result the box shows what the card's current model says (a moved card's redraw has run by now).
        const entry = cards.get(key);
        const model = entry === undefined ? null : modelOf(entry.li);
        if (model !== null) input.checked = model.completed;
      });
    },
    onBlocked: (reason) => {
      if (reasonGate !== null && reasonGate() === true) return; // select mode's Undo guard: a refusal must not end the Undo of the write before it
      toast(reason);
    },
    onEdit: (key) => openEdit(key),
    onDismiss: (key) => { actions.dismiss(key); },
    onRestore: (key) => { actions.restore(key); },
    onMenu: (anchor, key, opts) => actions.openMenu(anchor, key, opts), // the menu's element is recorded by `actions`' own onMenu (the picker's too)
    onMoveTop: (key) => { actions.moveToTop(key); },
    onSwap: (anchor, key, opts) => actions.openSwap(anchor, key, opts), // ⇄'s picker: recorded by `actions`' own onMenu like ⋯'s
    onInsert: (key) => openInsert(key),
    onSelect: (key, checked, opts) => selectCard(key, checked, opts),
  };

  /** A box or a card click: see the header's selection paragraph. */
  function selectCard(key, checked, { shift = false } = {}) {
    if (selectingOn) {
      const fresh = freshState();
      const at = fresh.keys.indexOf(key);
      const view = at < 0 ? null : fresh.views[at];
      const counts = idCounts(fresh.views);
      if (view !== null && selectReason(view, counts) === null && shownIds(fresh.arranged, counts, fresh.type).has(view.id)) {
        const id = view.id;
        let range = [];
        if (shift && checked) {
          range = selectRange(fresh.arranged.active.map((v) => (isObj(v) && typeof v.id === 'string' && counts.get(v.id) === 1 ? v.id : null)), anchor, id);
        }
        if (range.length > 0) for (const r of range) selected.add(r);
        else if (checked) selected.add(id);
        else selected.delete(id);
        anchor = id;
        notifySelection();
      }
    }
    request(); // one draw: it puts every box back to what the selection says
  }

  // ---------- the task dialog ----------
  /**
   * v1.5.0 (item 4): open the task dialog for the item of the card key `key`, from the FRESH views: gone is `WORDS.missing`, else the dialog with its `editReason`
   * (read-only when the item can't change) and the list's `report`. `onClosed` (optional) runs when the dialog this call opened has closed (not when one was
   * already open). No focus step: the caller has its own. Returns the dialog's handle, or null.
   */
  function openItem(key, onClosed) {
    if (typeof key !== 'string') throw typeError('openItem: key must be a string');
    if (onClosed !== undefined && typeof onClosed !== 'function') throw typeError('openItem: onClosed must be a function');
    if (destroyed) return null;
    const found = lookup(key);
    if (found === null) {
      toast(WORDS.missing);
      return null;
    }
    const first = taskDialogState().open === null;
    const reason = editReason(found.view, { views: store.tasks().views, state: stateOf() });
    const handle = openTask(doc, { store, raster, report: actions.report, view: found.view, reason, reminders });
    if (first && onClosed !== undefined && handle !== null && handle !== undefined) {
      handle.result.then(() => {
        if (!destroyed) onClosed();
      });
    }
    return handle;
  }

  /** Open Edit for the card of `key`; the focus goes back to the card's Edit button (looked up again when the dialog closes: a save that changes the kind or moves the card to Past rebuilds the card in place), else to `#list`. */
  function openEdit(key) {
    return openItem(key, () => {
      const entry = cards.get(key);
      const edit = entry === undefined ? null : controlOf(entry.li, 'edit');
      if (edit !== null && edit.isConnected === true) edit.focus();
      // A card moved into a closed Past accordion cannot take the focus (focus() does nothing there): the list root does (FX10-9).
      if (edit === null || edit.isConnected !== true || doc.activeElement !== edit) root.focus();
    });
  }

  /**
   * v1.4.2 (item 9): the insert line under the card of `key` opens New at that place. The store's reason comes first (a toast, no dialog, as ＋ New); then the card is looked up in
   * the FRESH views: gone is `WORDS.missing`; one whose fresh move entry has no `insert` (completed, held, no longer unique, a sort, a search or a type since the draw) opens nothing.
   * The slot is its place in the fresh arranged Active section plus one, `ids` the section's unique ids (`null` for a card that is not unique). The focus goes back to the line's
   * button when the dialog closes, else to `#list`.
   */
  function openInsert(key) {
    const reason = storeReason(stateOf());
    if (reason !== null) {
      toast(reason);
      return null;
    }
    const fresh = freshState();
    const at = fresh.keys.indexOf(key);
    if (at < 0) {
      toast(WORDS.missing);
      return null;
    }
    const view = fresh.views[at];
    const move = fresh.moveOf.get(view);
    if (move === null || move === undefined || move.insert !== true) return null;
    const counts = new Map();
    for (const v of fresh.views) if (isObj(v) && typeof v.id === 'string') counts.set(v.id, (counts.get(v.id) ?? 0) + 1);
    const ids = fresh.arranged.active.map((v) => (typeof v.id === 'string' && counts.get(v.id) === 1 ? v.id : null));
    const slot = fresh.arranged.active.indexOf(view) + 1;
    const place = insertPlace(ids, slot);
    const first = taskDialogState().open === null;
    const handle = openTask(doc, { store, raster, report: actions.report, view: null, reason: null, insert: { place, position: slot + 1 }, reminders });
    if (first && handle !== null && handle !== undefined) {
      handle.result.then(() => {
        if (destroyed) return;
        const entry = cards.get(key);
        const line = entry === undefined ? null : controlOf(entry.li, 'insert');
        if (line !== null && line.isConnected === true) line.focus();
        if (line === null || line.isConnected !== true || doc.activeElement !== line) root.focus();
      });
    }
    return handle;
  }

  // ---------- the draw ----------
  const MENU_ANCHORS = ['more', 'swap'];
  const isCard = (el) => cardEls.has(el);
  const cardsIn = (ul) => Array.from(ul.children).filter(isCard);
  const sectionKeys = (name) => [...cards].filter(([, e]) => e.section === name).map(([k]) => k);
  const keyOrder = (ul) => cardsIn(ul).map((li) => modelOf(li).key);

  /** Close the open menu when it hangs from one of the card's menu buttons (⋯ or ⇄); true when it did. */
  function closeMenuOf(li) {
    for (const name of MENU_ANCHORS) {
      const anchor = controlOf(li, name);
      if (anchor !== null && isMenuOpen(anchor)) {
        closeMenu();
        return true;
      }
    }
    return false;
  }

  function removeEntry(key, entry) {
    closeMenuOf(entry.li);
    entry.li.remove();
    cards.delete(key);
  }

  /** The recorded control of a card the focus is in: the one that is focused, else `chk` (a link or a pill inside the card; an event has none, so the rule falls to Edit). */
  const recordedControl = (li, active) => ['sel', 'more', 'edit', 'dismiss', 'restore', 'top', 'swap', 'insert', 'chk'].find((name) => controlOf(li, name) === active) ?? 'chk';

  /**
   * The same control of a card, else its Edit, else its ⋯, or null (the focus rule's fallback for every recorded control). In select mode a card's box is its one visible control
   * (the checkbox, Edit and ⋯ are hidden), so it comes first for every name; outside it a recorded `sel` has no visible box to go to and falls to Edit.
   */
  const controlOrNearest = (li, name) => {
    const selecting = modelOf(li)?.selecting === true;
    if (selecting) return controlOf(li, 'sel') ?? controlOf(li, 'edit') ?? controlOf(li, 'more');
    return (name === 'sel' ? null : controlOf(li, name)) ?? controlOf(li, 'edit') ?? controlOf(li, 'more');
  };

  function focusProbe() {
    const active = doc.activeElement;
    if (active === null || active === undefined) return null;
    for (const [key, entry] of cards) {
      if (!entry.li.contains(active)) continue;
      return { key, section: entry.section, li: entry.li, el: active, menu: false, control: recordedControl(entry.li, active), before: keyOrder(ulOf(entry.section)) };
    }
    // The focus is in a card's open menu or swap picker (a child of body): the card's own control for the focus rule is the button it hangs from, its ⋯ or its ⇄.
    if (menuEl !== null && menuEl.contains(active)) {
      for (const [key, entry] of cards) {
        for (const name of MENU_ANCHORS) {
          const anchor = controlOf(entry.li, name);
          if (anchor === null || !isMenuOpen(anchor)) continue;
          return { key, section: entry.section, li: entry.li, el: active, menu: true, control: name, before: keyOrder(ulOf(entry.section)) };
        }
      }
    }
    return null;
  }

  function restoreFocus(probe) {
    if (probe === null) return;
    const entry = cards.get(probe.key);
    if (entry !== undefined && entry.section === probe.section) {
      // A card that stays keeps the focus where it is: a link or a pill inside it, or its open menu (O6-3). Only a focused element the draw removed
      // (an `@` card that was replaced) goes to the new card's control.
      if (probe.menu) {
        const anchor = controlOf(entry.li, probe.control);
        if (entry.li === probe.li && anchor !== null && isMenuOpen(anchor)) return;
      } else if (entry.li.contains(probe.el)) {
        // A card that was moved by `place` loses the focus with the move (the browser drops the focus of a re-inserted node): it goes back to the same element, even when
        // that control is now `aria-disabled` (↑ after Move to top). A card that was not moved keeps it as it is.
        if (doc.activeElement !== probe.el) probe.el.focus();
        return;
      }
      const control = controlOrNearest(entry.li, probe.control);
      if (control !== null && doc.activeElement !== control) control.focus();
      return;
    }
    const next = focusAfter(probe.before, keyOrder(ulOf(probe.section)), probe.key);
    const target = next === null ? null : cards.get(next);
    const control = target === undefined || target === null ? null : controlOrNearest(target.li, probe.control);
    if (control !== null) control.focus();
    else root.focus();
  }

  /** Put the cards of `desired` in order in `ul`, moving only those that are out of order (a longest increasing run stays), before the empty line. */
  function place(ul, empty, desired) {
    const current = cardsIn(ul);
    const at = new Map(current.map((li, i) => [li, i]));
    const keep = keepFlags(desired.map((li) => (at.has(li) ? at.get(li) : -1)));
    let ref = empty;
    for (let i = desired.length - 1; i >= 0; i--) {
      if (!keep[i]) ul.insertBefore(desired[i], ref);
      ref = desired[i];
    }
  }

  function setEmpty(el, wanted, text) {
    el.hidden = !wanted;
    if (wanted && el.textContent !== text) el.textContent = text;
  }

  function draw() {
    deferred = false;
    const myGen = ++gen;
    const views = store.tasks().views;
    lastViews = views;
    const state = stateOf();
    lastSignature = signatureOf(state);
    const keys = cardKeys(views);
    const keyOf = new Map(views.map((v, i) => [v, keys[i]]));
    const base = context();
    const type = filter.state().type;
    // A hold lasts while its view is completed: one that was seen completed and no longer is (an Undo, another tab) or is gone ends. One not yet seen completed waits for its write.
    for (const [key, hold] of [...holds]) {
      const view = views[keys.indexOf(key)];
      if (view === undefined) dropHold(key);
      else if (view.completed === true) hold.seen = true;
      else if (hold.seen) dropHold(key);
    }
    const { arranged, moveOf } = arrangeFresh(views, keyOf, base);
    const counts = idCounts(views);
    let pruned = false;
    if (selectingOn && selected.size > 0) { // the pruning rule: only the ids of shown, selectable cards stay
      const shown = shownIds(arranged, counts, type);
      for (const id of [...selected]) {
        if (shown.has(id)) continue;
        selected.delete(id);
        pruned = true;
      }
    }
    const probe = focusProbe();

    const wanted = new Set();
    const plan = { active: [], completed: [], past: [] };
    let heldDrawn = 0; // held completed cards drawn in Active: the Completed section is not empty while one waits for its move (FX11-4)
    for (const name of SECTIONS) {
      for (const view of arranged[name]) {
        const key = keyOf.get(view);
        const held = holds.has(key) && view.completed === true;
        const reason = selectReason(view, counts);
        const model = cardModel(view, { ...base, key, held, move: moveOf.get(view) ?? null, select: { on: selectingOn, selected: selectingOn && reason === null && selected.has(view.id), reason } });
        if (held) heldDrawn += 1;
        wanted.add(key);
        let entry = cards.get(key);
        if (entry !== undefined && !sameModel(modelOf(entry.li), model)) {
          if (key.charCodeAt(0) === 64) { // '@': a task without an id; its key is its place, so a different model is a different card
            removeEntry(key, entry);
            entry = undefined;
          } else {
            const was = modelOf(entry.li);
            if (was.kind !== model.kind || was.past !== model.past) { // the card is rebuilt, its ⋯ and ⇄ replaced: an open menu would stay behind, cut off from them (FX10-2)
              closeMenuOf(entry.li);
            } else if (was.canMove && !model.canMove) { // ⇄ goes (the card was completed, held or went past in another tab): the picker it opened goes with it
              const swap = controlOf(entry.li, 'swap');
              if (swap !== null && isMenuOpen(swap)) closeMenu();
            }
            updateCard(entry.li, model);
          }
        }
        if (entry === undefined) {
          const li = buildCard(doc, model, handlers);
          cardEls.add(li);
          entry = { li, section: name };
          cards.set(key, entry);
        }
        entry.section = name;
        entry.li.classList.toggle('completing', held);
        plan[name].push(entry.li);
      }
    }
    for (const [key, entry] of [...cards]) if (!wanted.has(key)) removeEntry(key, entry);
    place(activeUl, activeEmpty, plan.active);
    activeUl.classList.toggle('lines', arranged.active.some((view) => moveOf.get(view)?.insert === true)); // item 10's room under the last card
    place(completedUl, completedEmpty, plan.completed);
    place(pastUl, pastEmpty, plan.past);

    const searching = query !== '';
    setEmpty(activeEmpty, plan.active.length === 0, state.readOnly === 'unreadable' ? WORDS.unreadableList : searching || type !== 'all' ? WORDS.noMatches : WORDS.emptyActive);
    setEmpty(completedEmpty, plan.completed.length === 0 && heldDrawn === 0, searching ? WORDS.noMatches : WORDS.emptyCompleted);
    setEmpty(pastEmpty, plan.past.length === 0, searching || type !== 'all' ? WORDS.noMatches : WORDS.emptyPast);
    // The counts are the sections' unfiltered sizes: Completed counts completed tasks only (a completed event is a dismissed one, in Past).
    const past = views.filter((v) => isPastEvent(v, base.now)).length;
    const done = views.filter((v) => v.completed === true && !isPastEvent(v, base.now)).length;
    if (done !== completedCount) {
      completedCount = done;
      summary.textContent = `Completed (${done})`;
    }
    if (past !== pastCount) {
      pastCount = past;
      pastSummary.textContent = WORDS.pastSummary(past);
    }
    // A section that can't hold the chosen type is hidden while the filter is on.
    details.hidden = type === 'events';
    pastDetails.hidden = type === 'tasks';

    // The files: a new scope asks for every file now, and only then does the previous scope close.
    const next = files.scope();
    const isCurrent = () => myGen === gen && !destroyed;
    for (const li of [...plan.active, ...plan.completed, ...plan.past]) fillFiles(li, next, isCurrent);
    const previous = scope;
    scope = next;
    if (previous !== null) previous.close();

    restoreFocus(probe);
    armClock(views, base.now);
    if (pruned) notifySelection();
  }

  function signatureOf(state) {
    return [state.phase, state.readOnly, state.files, isObj(state.inline) && state.inline.moving === true, state.pendingForeign !== null && state.pendingForeign !== undefined].join('|');
  }

  function safeDraw() {
    try {
      draw();
    } catch (err) {
      throwLater(err);
      try {
        armClock(store.tasks().views, Date.now()); // the clock must not stop because one draw failed
      } catch {
        // nothing more to do: the error above is the one that matters
      }
    }
    if (options.onDrawn === undefined) return;
    try {
      options.onDrawn(); // after a failed draw too: what the page shows beside the list follows the store, not the cards
    } catch (err) {
      throwLater(err);
    }
  }

  /** The sort and type listeners of the search bar whose call was held back by a drag: `{ fn, control, pending }`. */
  const barListeners = new Set();

  function flush() {
    if (destroyed || busyDrag()) return;
    if (deferred) safeDraw();
    for (const rec of [...barListeners]) {
      if (!rec.pending) continue;
      rec.pending = false;
      try {
        rec.fn(rec.control.state());
      } catch (err) {
        throwLater(err);
      }
    }
  }

  function request() {
    if (destroyed) return;
    if (busyDrag()) {
      deferred = true;
      return;
    }
    safeDraw();
  }

  // ---------- the store ----------
  const offs = [];
  offs.push(store.on('change', (e) => {
    if (e === null || typeof e !== 'object' || e.what !== 'tasks') return;
    if (store.tasks().views === lastViews && !busyDrag()) return;
    request();
  }));
  offs.push(store.on('state', (s) => {
    applyBusyState(s);
    if (signatureOf(s) === lastSignature && store.tasks().views === lastViews) return;
    request();
  }));

  // ---------- search and sort ----------
  /** The bar's view of a control: the same, except that a followed change is held back while a drag or a drop's move is pending (item 19 for the sort, item 10 for the type). */
  const deferring = (control) => ({
    state: () => control.state(),
    change: (v) => control.change(v),
    onChange(fn) {
      const rec = { fn, control, pending: false };
      barListeners.add(rec);
      return () => { barListeners.delete(rec); };
    },
  });
  const sortForBar = deferring(sort);
  const filterForBar = deferring(filter);
  if (created !== undefined) offs.push(created.onChange(() => request()));
  for (const control of [sort, filter]) {
    offs.push(control.onChange((s) => {
      request();
      for (const rec of [...barListeners]) {
        if (rec.control !== control) continue;
        if (busyDrag()) rec.pending = true;
        else rec.fn(s);
      }
    }));
  }
  const bar = createSearchBar(doc, {
    sort: sortForBar,
    filter: filterForBar,
    onQuery: (q) => {
      query = q;
      request();
    },
  });

  // ---------- drag ----------
  const dragContext = (view) => ({ views: store.tasks().views, query, sort: sort.state().sort, type: filter.state().type, state: stateOf(), view });

  function startReason(li) {
    const model = modelOf(li);
    if (model === null) return WORDS.missing;
    if (model.held || model.completed) return WORDS.missing; // a guard only: a held or completed card's handle is hidden and takes no pointer (a held card is not a drag source)
    const found = lookup(model.key);
    if (found === null) return WORDS.missing;
    const c = dragContext(found.view);
    return dragReason(found.view, c);
  }

  function onDrop({ item, items, slot }) {
    const model = modelOf(item);
    const found = model === null ? null : lookup(model.key);
    if (found === null) {
      toast(WORDS.missing);
      deferred = true;
      return;
    }
    const reason = dragReason(found.view, dragContext(found.view));
    if (reason !== null) {
      toast(reason);
      deferred = true;
      return;
    }
    activeUl.insertBefore(item, items[slot] ?? activeEmpty); // the card lands at once; the store's change confirms it
    const place = drag.dropPlace(items.map((el) => modelOf(el)?.id ?? null), slot);
    movePending += 1;
    actions.move(model.key, place).then((res) => {
      movePending -= 1;
      if (res === null || res.status !== 'written') deferred = true; // not stored: redraw from the store (the card goes back)
      flush();
    });
  }

  engine = drag.createPointerDrag(doc, {
    container: activeUl,
    item: 'li.card',
    mode: 'list',
    targets: () => cardsIn(activeUl),
    canStart: (li) => startReason(li) ?? true,
    onRefuse: (li, reason) => toast(reason),
    onDrop,
    onEnd: () => flush(),
    insets: () => {
      const header = doc.querySelector('.app-header');
      return { top: header === null ? 0 : header.getBoundingClientRect().bottom, bottom: 0 };
    },
  });

  // ---------- another day (v1.5.2, item 3) ----------
  function rescheduleCheck(key) {
    if (typeof key !== 'string') throw typeError('rescheduleCheck: key must be a string');
    if (destroyed) return Object.freeze({ reason: WORDS.missing, from: '' });
    return actions.rescheduleCheck(key);
  }

  function reschedule(key, move) {
    if (typeof key !== 'string') throw typeError('reschedule: key must be a string');
    if (!isObj(move)) throw typeError('reschedule: move must be an object');
    if (destroyed) return Promise.resolve(null);
    return actions.reschedule(key, move);
  }

  // ---------- the clock ----------
  const callClock = () => {
    if (options.onClock === undefined) return;
    try {
      options.onClock();
    } catch (err) {
      throwLater(err);
    }
  };

  /**
   * (Re)arm the clock (the list's time-of-day timer; each hold has its own): the earlier of the next local midnight, the smallest end (`eventEndInstant`) of an event
   * of `views` that ends after `now` and the smallest due instant (`instantOf`) of a timed task that is not completed and lies after `now`, a second later. Every delay is under 25 hours (the midnight bound), so none needs a cap. It reads and writes no storage.
   */
  function armClock(views, now) {
    if (clockTimer !== null) clearTimeout(clockTimer);
    clockTimer = null;
    if (destroyed) return;
    let wait = msToNextLocalMidnight(now);
    for (const view of views) {
      if (view.kind === 'event') {
        const end = eventEndInstant(view.due, view.dueTime, view.endTime);
        if (end !== null && end > now && end - now < wait) wait = end - now;
      } else if (view.completed !== true && isDate(view.due) && isTime(view.dueTime)) { // a timed task turns overdue at its instant
        const at = instantOf(view.due, view.dueTime);
        if (at !== null && at > now && at - now < wait) wait = at - now;
      }
    }
    if (!Number.isFinite(wait)) return;
    clockTimer = setTimeout(wake, wait + 1000);
  }

  /** The clock woke the list: draw with the new `now` (and date), tell the page, and arm again (the draw arms, but a draw held back by a drag does not). */
  function wake() {
    clockTimer = null;
    if (destroyed) return;
    request();
    callClock();
    armClock(store.tasks().views, Date.now());
  }
  const onVisible = () => {
    if (destroyed || doc.visibilityState !== 'visible') return;
    request(); // a page that slept past a midnight or an end catches up at once
    callClock();
    armClock(store.tasks().views, Date.now());
  };
  doc.addEventListener('visibilitychange', onVisible);

  // Closing (or opening) an accordion changes what is shown: in select mode the draw prunes the selection (v1.4.3).
  const onAccordion = () => {
    if (selectingOn) request();
  };
  details.addEventListener('toggle', onAccordion);
  pastDetails.addEventListener('toggle', onAccordion);

  // ---------- the selection (v1.4.3, item 10) ----------
  /** The selected ids that are shown, with their counts, from the FRESH views at this call (see the header's pruning rule). */
  function selectionNow() {
    if (!selectingOn) return Object.freeze({ on: false, ids: Object.freeze([]), tasks: 0, events: 0, inline: 0, live: 0 });
    const fresh = freshState();
    const shown = shownIds(fresh.arranged, idCounts(fresh.views), fresh.type);
    const ids = [];
    let events = 0;
    let inline = 0;
    let live = 0;
    for (const view of fresh.views) {
      if (!isObj(view) || typeof view.id !== 'string' || !selected.has(view.id) || !shown.has(view.id)) continue;
      ids.push(view.id);
      if (view.kind === 'event') events += 1;
      if (view.holdsInline === true) inline += 1;
      if (view.completed !== true && !isPastEvent(view, fresh.base.now)) live += 1;
    }
    return Object.freeze({ on: true, ids: Object.freeze(ids), tasks: ids.length - events, events, inline, live });
  }

  function setSelecting(on) {
    if (typeof on !== 'boolean') throw typeError('setSelecting: on must be a boolean');
    if (destroyed) return;
    const changed = selectingOn !== on || selected.size > 0;
    selectingOn = on;
    selected.clear();
    anchor = null;
    if (changed) notifySelection();
    request();
  }

  function clearSelection() {
    if (destroyed) return;
    const changed = selected.size > 0;
    selected.clear();
    anchor = null;
    if (changed) notifySelection();
    request();
  }

  /** The control `controlOrNearest(li, 'chk')` names, of the card whose key (its `li[data-key]`, `cardKeys`: not always its id) is `key`, gets the focus; false when there is no such card. */
  function focusCardControl(key) {
    if (typeof key !== 'string') throw typeError('focusCardControl: key must be a string');
    if (destroyed) return false;
    const fresh = freshState();
    const entry = fresh.keys.includes(key) ? cards.get(key) : undefined;
    const control = entry === undefined ? null : controlOrNearest(entry.li, 'chk');
    if (control === null) return false;
    control.focus();
    return doc.activeElement === control; // a control in a closed accordion takes no focus
  }

  applyBusyState(stateOf());
  safeDraw();

  return Object.freeze({
    state() {
      const s = sort.state();
      return Object.freeze({
        query,
        sort: s.sort,
        sortStored: s.stored,
        type: filter.state().type,
        searchOpen: bar.state().open,
        deferred,
        selecting: selectingOn,
        selected: selectionNow().ids,
        active: Object.freeze(keyOrder(activeUl)),
        completed: Object.freeze(keyOrder(completedUl)),
        past: Object.freeze(keyOrder(pastUl)),
      });
    },
    openSearch(focus, opener) {
      bar.open(focus, { from: opener });
    },
    setSelecting,
    selecting: () => selectingOn,
    selection: selectionNow,
    clearSelection,
    onSelection(fn) {
      if (typeof fn !== 'function') throw typeError('onSelection: fn must be a function');
      selListeners.add(fn);
      return () => { selListeners.delete(fn); };
    },
    setReasonGate(fn) {
      if (fn !== null && typeof fn !== 'function') throw typeError('setReasonGate: fn must be a function or null');
      reasonGate = fn;
    },
    focusCardControl,
    openItem,
    rescheduleCheck,
    reschedule,
    openNew({ kind, today } = {}) {
      const opts = { store, raster, report: actions.report, view: null, reason: null, reminders };
      if (kind !== undefined) {
        opts.kind = kind; // ＋ Event: the dialog opens with Event pressed and `today` (a date the page passes) set
        opts.today = today;
      }
      return openTask(doc, opts);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const off of offs) off();
      if (clockTimer !== null) clearTimeout(clockTimer);
      clockTimer = null;
      for (const key of [...holds.keys()]) dropHold(key);
      doc.removeEventListener('visibilitychange', onVisible);
      details.removeEventListener('toggle', onAccordion);
      pastDetails.removeEventListener('toggle', onAccordion);
      selListeners.clear();
      reasonGate = null;
      engine.destroy();
      if (scope !== null) scope.close();
      scope = null;
    },
  });
}
