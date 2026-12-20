// src/ui/list.js (v1.3.6, items 12, 13, 18, 19 and 22; v1.3.7, items 15 and 16; roadmap sections 4.4, 5 and 7): the new app's list. It draws the store's views as F3's cards into `#list`:
// the Active section (a `ul` of cards, the Active empty text) and the Completed accordion (`details.b-acc`), filtered and sorted by the search bar, and is
// the one place that decides WHEN a draw may happen.
//
//   const list = createList(document, { store, files, sort, raster, onExport });   // `files` is a blob cache (src/core/blobs.js), `sort` a sort control (src/ui/sort.js), `raster` the rasterizer (src/ui/raster.js) the task dialog's own blob cache uses
//   list.state()          frozen { query, sort, sortStored, searchOpen, deferred, active: [keys], completed: [keys] }
//   list.openSearch(focus)  'search' or 'sort': opens the search bar and focuses its field or its select
//   list.openNew()        opens the task dialog in New mode (＋ New and `N`) with this list's `report`; returns its handle
//   list.destroy()        ends every subscription, timer and listener; later calls do nothing
//   `onExport` (v1.3.8, item 21, optional): the page's one exporter; with it the inline Delete question gains an Export button (actions.js); absent: no button.
//
// It subscribes to the store itself: a `change` of `tasks` whose `tasks().views` is a new array, and every `state` event that changes what a card shows
// (a store state's phase, read-only reason, files, inline move or pending foreign write), redraw; `busy` is `aria-busy` and the class `busy` on `#list` at once.
// A draw is KEYED (`cardKeys`): an unchanged model keeps its element, a changed one is `updateCard`ed, new ones are built, gone ones removed and elements
// moved only when out of order (a longest increasing run stays put); under an `@` key (a task without an id) a model that differs is a new card. The
// keys live in a `Map`: no plain object is keyed by an id or a key and no selector is built from one. A draw never writes and never throws (its error is
// thrown again from a timer). **While `dragActive()` is true, or a drop's move has not settled, nothing is drawn**: the change, a sort or query change, the
// search bar's open on a followed sort change and the day change are recorded and drawn once, after the move settles or at the drag's end.
// **The focus rule:** when the focused element was inside a card that left its section in a draw, the focus goes to the same control of the card that took its
// place (`focusAfter`: the next card, else the previous), else to `#list`; the focus inside a card's open menu counts as that card's ⋯. A card that stays keeps the focus wherever it is (a link, a pill, its menu).
// A card menu whose anchor is removed is closed.
// **Edit** (v1.3.7): a card's Edit button looks the card up in the FRESH views and opens the task dialog (src/ui/dialog-task.js) with `editReason`; a card removed
// while its dialog is open leaves the dialog alone, and when the dialog closes the focus goes to the Edit button it came from if that is still in the page, else `#list`.
// **Files:** each draw opens a new blob-cache scope, asks it for every file the cards show, THEN closes the previous draw's scope.
// **Drag:** one `createPointerDrag` engine on the Active `ul`; a drop moves the card element at once and calls `moveItem`; a drop is checked again
// (`dragReason`) on the fresh views, the live query and the live sort, and a source another tab deleted is `missing`.
//
// It never writes storage and never calls `mutateTasks` (every change is a store operation of actions.js). `options.drag` and `options.ask` are test seams for
// the engine and the inline delete's question, and `options.openTask` (default `openTaskDialog`) for the dialog.

import { localDate } from '../core/time.js';
import { createActions } from './actions.js';
import { openTaskDialog, taskDialogState } from './dialog-task.js';
import { buildCard, controlOf, fillFiles, modelOf, updateCard } from './card.js';
import {
  WORDS, arrange, cardKeys, cardModel, dragReason, editReason, focusAfter, repeatReasons, sameModel, storeReason,
} from './list-model.js';
import { closeMenu, isMenuOpen } from './menus.js';
import { createPointerDrag, dragActive, dropPlace } from './pointer-drag.js';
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
  const { store, files, sort, raster } = options;
  if (!hasFns(store, ['tasks', 'state', 'on', 'updateItem', 'deleteItems', 'duplicateItem', 'moveItem'])) throw typeError('store must be a store');
  if (!hasFns(files, ['scope'])) throw typeError('files must be a blob cache');
  if (!hasFns(sort, ['state', 'change', 'onChange'])) throw typeError('sort must have state, change and onChange');
  if (!hasFns(raster, ['svg', 'bitmap'])) throw typeError('raster must have svg and bitmap');
  const openTask = options.openTask ?? openTaskDialog;
  if (typeof openTask !== 'function') throw typeError('openTask must be a function');
  const drag = options.drag ?? { createPointerDrag, dragActive, dropPlace };
  if (!hasFns(drag, ['createPointerDrag', 'dragActive', 'dropPlace'])) throw typeError('drag must hold the engine');
  if (options.onExport !== undefined && typeof options.onExport !== 'function') throw typeError('onExport must be a function');
  const root = doc.getElementById('list');
  if (root === null) throw typeError('the page has no #list');

  // ---------- the structure ----------
  const activeUl = doc.createElement('ul');
  activeUl.className = 'cards active-cards';
  activeUl.setAttribute('aria-label', 'Active tasks');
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
  root.append(activeUl, details);

  // ---------- what the list holds ----------
  /** key -> { li, section }: the cards in the page. */
  const cards = new Map();
  const cardEls = new WeakSet();
  let query = '';
  let today = localDate(Date.now());
  let gen = 0;
  let scope = null;
  let deferred = false;
  let movePending = 0;
  let destroyed = false;
  let lastViews = null;
  let lastSignature = '';
  let completedCount = -1;
  let dayTimer = null;
  let menuEl = null;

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

  const busyDrag = () => drag.dragActive() || movePending > 0;
  const stateOf = () => store.state();

  function context() {
    const state = stateOf();
    return { today, moving: isObj(state.inline) && state.inline.moving === true, blocked: storeReason(state), files: state.files === 'available' };
  }

  /** `{ view, model }` of a card key from the FRESH views, or null; the model carries Delete's `repeat` reason (the card itself does not show it). */
  function lookup(key) {
    const views = store.tasks().views;
    const at = cardKeys(views).indexOf(key);
    if (at < 0) return null;
    return { view: views[at], model: cardModel(views[at], { ...context(), key, repeat: repeatReasons(views)[at] }) };
  }

  const actions = createActions(doc, { store, lookup, ask: options.ask, onExport: options.onExport });

  const toast = (text) => showToast(doc, { text, kind: 'error' });

  const handlers = {
    onToggle(key, checked, input) {
      actions.complete(key, checked).then(() => {
        // The browser already toggled the box. A refusal or a failure emits no change, and a card of a repeated id completes the FIRST item, so its own
        // model does not change either: after any result the box shows what the card's current model says (a moved card's redraw has run by now).
        const entry = cards.get(key);
        const model = entry === undefined ? null : modelOf(entry.li);
        if (model !== null) input.checked = model.completed;
      });
    },
    onBlocked: (reason) => toast(reason),
    onEdit: (key) => openEdit(key),
    onMenu: (anchor, key, opts) => {
      const menu = actions.openMenu(anchor, key, opts);
      if (menu !== null && menu !== undefined) menuEl = menu.element;
      return menu;
    },
  };

  // ---------- the task dialog ----------
  /** Open Edit for the card of `key`, from the FRESH views; the focus goes back to its Edit button, else to `#list`. */
  function openEdit(key) {
    const found = lookup(key);
    if (found === null) {
      toast(WORDS.missing);
      return null;
    }
    const entry = cards.get(key);
    const opener = entry === undefined ? null : controlOf(entry.li, 'edit');
    const first = taskDialogState().open === null;
    const reason = editReason(found.view, { views: store.tasks().views, state: stateOf() });
    const handle = openTask(doc, { store, raster, report: actions.report, view: found.view, reason });
    if (first && handle !== null && handle !== undefined) {
      handle.result.then(() => {
        if (destroyed) return;
        if (opener !== null && opener.isConnected === true) opener.focus();
        else root.focus();
      });
    }
    return handle;
  }

  // ---------- the draw ----------
  const isCard = (el) => cardEls.has(el);
  const cardsIn = (ul) => Array.from(ul.children).filter(isCard);
  const sectionKeys = (name) => [...cards].filter(([, e]) => e.section === name).map(([k]) => k);
  const keyOrder = (ul) => cardsIn(ul).map((li) => modelOf(li).key);

  function removeEntry(key, entry) {
    const more = controlOf(entry.li, 'more');
    if (more !== null && isMenuOpen(more)) closeMenu();
    entry.li.remove();
    cards.delete(key);
  }

  function focusProbe() {
    const active = doc.activeElement;
    if (active === null || active === undefined) return null;
    for (const [key, entry] of cards) {
      if (!entry.li.contains(active)) continue;
      const ul = entry.section === 'active' ? activeUl : completedUl;
      return { key, section: entry.section, li: entry.li, el: active, menu: false, control: active === controlOf(entry.li, 'more') ? 'more' : active === controlOf(entry.li, 'edit') ? 'edit' : 'chk', before: keyOrder(ul) };
    }
    // The focus is in a card's open menu (a child of body): the card's own control for the focus rule is its ⋯.
    if (menuEl !== null && menuEl.contains(active)) {
      for (const [key, entry] of cards) {
        const more = controlOf(entry.li, 'more');
        if (more === null || !isMenuOpen(more)) continue;
        const ul = entry.section === 'active' ? activeUl : completedUl;
        return { key, section: entry.section, li: entry.li, el: active, menu: true, control: 'more', before: keyOrder(ul) };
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
        const more = controlOf(entry.li, 'more');
        if (entry.li === probe.li && more !== null && isMenuOpen(more)) return;
      } else if (entry.li.contains(probe.el)) {
        return;
      }
      const control = controlOf(entry.li, probe.control);
      if (control !== null && doc.activeElement !== control) control.focus();
      return;
    }
    const ul = probe.section === 'active' ? activeUl : completedUl;
    const next = focusAfter(probe.before, keyOrder(ul), probe.key);
    const target = next === null ? null : cards.get(next);
    const control = target === undefined || target === null ? null : controlOf(target.li, probe.control) ?? controlOf(target.li, 'chk');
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
    const arranged = arrange(views, { query, sort: sort.state().sort });
    const probe = focusProbe();

    const wanted = new Set();
    const plan = { active: [], completed: [] };
    for (const name of ['active', 'completed']) {
      for (const view of arranged[name]) {
        const key = keyOf.get(view);
        const model = cardModel(view, { ...base, key });
        wanted.add(key);
        let entry = cards.get(key);
        if (entry !== undefined && !sameModel(modelOf(entry.li), model)) {
          if (key.charCodeAt(0) === 64) { // '@': a task without an id; its key is its place, so a different model is a different card
            removeEntry(key, entry);
            entry = undefined;
          } else {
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
        plan[name].push(entry.li);
      }
    }
    for (const [key, entry] of [...cards]) if (!wanted.has(key)) removeEntry(key, entry);
    place(activeUl, activeEmpty, plan.active);
    place(completedUl, completedEmpty, plan.completed);

    const searching = query !== '';
    setEmpty(activeEmpty, plan.active.length === 0, state.readOnly === 'unreadable' ? WORDS.unreadableList : searching ? WORDS.noMatches : WORDS.emptyActive);
    setEmpty(completedEmpty, plan.completed.length === 0, searching ? WORDS.noMatches : WORDS.emptyCompleted);
    const done = views.filter((v) => v.completed === true).length;
    if (done !== completedCount) {
      completedCount = done;
      summary.textContent = `Completed (${done})`;
    }

    // The files: a new scope asks for every file now, and only then does the previous scope close.
    const next = files.scope();
    const isCurrent = () => myGen === gen && !destroyed;
    for (const li of [...plan.active, ...plan.completed]) fillFiles(li, next, isCurrent);
    const previous = scope;
    scope = next;
    if (previous !== null) previous.close();

    restoreFocus(probe);
  }

  function signatureOf(state) {
    return [state.phase, state.readOnly, state.files, isObj(state.inline) && state.inline.moving === true, state.pendingForeign !== null && state.pendingForeign !== undefined].join('|');
  }

  function safeDraw() {
    try {
      draw();
    } catch (err) {
      throwLater(err);
    }
  }

  /** The sort listeners of the search bar whose call was held back by a drag. */
  const barListeners = new Set();

  function flush() {
    if (destroyed || busyDrag()) return;
    if (deferred) safeDraw();
    for (const rec of [...barListeners]) {
      if (!rec.pending) continue;
      rec.pending = false;
      try {
        rec.fn(sort.state());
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
  const sortForBar = {
    state: () => sort.state(),
    change: (s) => sort.change(s),
    onChange(fn) {
      const rec = { fn, pending: false };
      barListeners.add(rec);
      return () => { barListeners.delete(rec); };
    },
  };
  offs.push(sort.onChange((s) => {
    request();
    for (const rec of [...barListeners]) {
      if (busyDrag()) rec.pending = true;
      else rec.fn(s);
    }
  }));
  const bar = createSearchBar(doc, {
    sort: sortForBar,
    onQuery: (q) => {
      query = q;
      request();
    },
  });

  // ---------- drag ----------
  const dragContext = (view) => ({ views: store.tasks().views, query, sort: sort.state().sort, state: stateOf(), view });

  function startReason(li) {
    const model = modelOf(li);
    if (model === null) return WORDS.missing;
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

  const engine = drag.createPointerDrag(doc, {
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

  // ---------- the day ----------
  function checkDay() {
    const now = localDate(Date.now());
    if (now === today) return;
    today = now;
    request();
  }
  function armDay() {
    if (dayTimer !== null) clearTimeout(dayTimer);
    dayTimer = setTimeout(() => {
      dayTimer = null;
      if (destroyed) return;
      checkDay();
      armDay();
    }, msToNextLocalMidnight(Date.now()) + 1000);
  }
  const onVisible = () => {
    if (destroyed || doc.visibilityState !== 'visible') return;
    checkDay();
    armDay();
  };
  doc.addEventListener('visibilitychange', onVisible);

  applyBusyState(stateOf());
  safeDraw();
  armDay();

  return Object.freeze({
    state() {
      const s = sort.state();
      return Object.freeze({
        query,
        sort: s.sort,
        sortStored: s.stored,
        searchOpen: bar.state().open,
        deferred,
        active: Object.freeze(keyOrder(activeUl)),
        completed: Object.freeze(keyOrder(completedUl)),
      });
    },
    openSearch(focus) {
      bar.open(focus);
    },
    openNew() {
      return openTask(doc, { store, raster, report: actions.report, view: null, reason: null });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const off of offs) off();
      if (dayTimer !== null) clearTimeout(dayTimer);
      dayTimer = null;
      doc.removeEventListener('visibilitychange', onVisible);
      engine.destroy();
      if (scope !== null) scope.close();
      scope = null;
    },
  });
}
