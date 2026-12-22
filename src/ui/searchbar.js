// src/ui/searchbar.js (v1.3.6, item 11; v1.4.0, item 11; roadmap section 5, F3's `.searchbar`): the search bar of the list, with the type and sort selects.
//
//   const bar = createSearchBar(document, { sort, filter, onQuery });
//   bar.open('search' | 'type' | 'sort', { from })   shows the bar and focuses the field (and selects its text), the type select or the sort select;
//                                 `from` (v1.4.3, item 8) is the element that opened it (the toolbar's 🔍 Search button), remembered for Close
//   bar.close()                   F3's closeSearch: clears the query, returns the type to All types and the sort to manual (each a write only when it
//                                 changes) and hides the bar; when the focus was inside the bar it goes to the opener (`from`) while that is in the page and
//                                 not hidden (the 🔍 Search button can be switched off meanwhile), else to the toolbar's ⋯ button (an open from the ⋯ menu
//                                 gives no `from`)
//   bar.state()                   frozen { open, query, type, sort } (`query` trimmed)
//
// `sort` is the sort control of src/ui/sort.js and `filter` the type filter's (`createFilterControl`): the bar reads only their `state`, `change` and
// `onChange`, so the list may pass wrappers that defer a followed change during a drag (item 19). `onQuery(query)` is called with the trimmed text at every
// `input` event, with no debounce, and with '' when Close clears a query. The selects show the effective sort and type at all times (B27) and follow their
// controls. The bar is open at load when the sort is not `manual` or the type is not `all`, so a stored sort or filter is never hidden silently; a followed
// change to a non-manual sort or a non-`all` type opens it and focuses nothing, and a followed change back to `manual` or `all` leaves it as it is. A failed
// save of a sort change shows SORT_NOT_SAVED, of a type change FILTER_NOT_SAVED, as an error toast.
//
// Every text goes in with `textContent` or as an attribute value. The bar is inserted right after `#toolbar`, so nothing above it or in the
// toolbar row moves (U7). No log, no storage word, no color.

import { createSelect } from './select.js';
import { FILTER_NOT_SAVED, SORT_NOT_SAVED } from './sort.js';
import { showToast } from './toasts.js';

export const SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'manual', label: 'Manual order' }),
  Object.freeze({ value: 'dueAsc', label: 'Due date, soonest first' }),
  Object.freeze({ value: 'dueDesc', label: 'Due date, latest first' }),
  Object.freeze({ value: 'title', label: 'Title A\u2013Z' }),
]);

export const TYPE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'all', label: 'All types' }),
  Object.freeze({ value: 'tasks', label: 'Tasks' }),
  Object.freeze({ value: 'events', label: 'Events' }),
]);

const typeError = (what) => new TypeError(`createSearchBar: ${what}`);
const throwLater = (err) => setTimeout(() => { throw err; });

export function createSearchBar(doc, options = {}) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function' || typeof doc.getElementById !== 'function') {
    throw typeError('doc must be a document');
  }
  if (options === null || typeof options !== 'object') throw typeError('options must be an object');
  const { sort, filter, onQuery } = options;
  if (sort === null || typeof sort !== 'object' || ['state', 'change', 'onChange'].some((n) => typeof sort[n] !== 'function')) {
    throw typeError('sort must have state, change and onChange');
  }
  if (filter === null || typeof filter !== 'object' || ['state', 'change', 'onChange'].some((n) => typeof filter[n] !== 'function')) {
    throw typeError('filter must have state, change and onChange');
  }
  if (typeof onQuery !== 'function') throw typeError('onQuery must be a function');
  const toolbar = doc.getElementById('toolbar');
  if (toolbar === null) throw typeError('the page has no #toolbar');
  const start = sort.state();
  if (start === null || typeof start !== 'object' || !SORT_OPTIONS.some((o) => o.value === start.sort)) throw typeError('sort.state() must give a sort');
  const startType = filter.state();
  if (startType === null || typeof startType !== 'object' || !TYPE_OPTIONS.some((o) => o.value === startType.type)) throw typeError('filter.state() must give a type');

  // From here on the DOM is used.
  const bar = doc.createElement('div');
  bar.id = 'search-bar';
  bar.className = 'searchbar';
  bar.setAttribute('role', 'search');

  const input = doc.createElement('input');
  input.id = 'search-input';
  input.type = 'search';
  input.setAttribute('aria-label', 'Search tasks');
  input.setAttribute('placeholder', 'Search tasks and events\u2026');
  input.setAttribute('autocomplete', 'off');

  let query = '';
  let isOpen = false;
  /** The element the last `open` came from (the toolbar's Search button), or null: where Close gives the focus back (v1.4.3). */
  let opener = null;

  /** Run a sort change and show the toast for a failed one. The control never rejects; a TypeError of it is a caller's mistake. */
  function sendSort(value) {
    let result;
    try {
      result = sort.change(value);
    } catch (error) {
      throwLater(error);
      return;
    }
    Promise.resolve(result).then((res) => {
      if (res !== null && typeof res === 'object' && res.status === 'failed') showToast(doc, { text: SORT_NOT_SAVED, kind: 'error' });
    });
  }

  /** Run a type change and show the toast for a failed one (as `sendSort`). */
  function sendType(value) {
    let result;
    try {
      result = filter.change(value);
    } catch (error) {
      throwLater(error);
      return;
    }
    Promise.resolve(result).then((res) => {
      if (res !== null && typeof res === 'object' && res.status === 'failed') showToast(doc, { text: FILTER_NOT_SAVED, kind: 'error' });
    });
  }

  const typeSelect = createSelect(doc, {
    id: 'type-select',
    label: 'Filter by type',
    options: TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    value: startType.type,
    onChange: (value) => sendType(value),
  });

  const select = createSelect(doc, {
    id: 'sort-select',
    label: 'Sort',
    options: SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
    value: start.sort,
    onChange: (value) => sendSort(value),
  });

  const closeButton = doc.createElement('button');
  closeButton.type = 'button';
  closeButton.id = 'search-close';
  closeButton.className = 'ghost-btn small';
  closeButton.textContent = 'Close';

  bar.append(input, typeSelect, select, closeButton);
  toolbar.after(bar);

  function show(open) {
    isOpen = open;
    bar.hidden = !open;
  }
  show(start.sort !== 'manual' || startType.type !== 'all');

  input.addEventListener('input', () => {
    query = String(input.value).trim();
    onQuery(query);
  });

  function open(focus = 'search', options = {}) {
    if (focus !== 'search' && focus !== 'type' && focus !== 'sort') throw typeError('open: focus must be search, type or sort');
    if (options === null || typeof options !== 'object') throw typeError('open: options must be an object');
    const { from } = options;
    if (from !== undefined && from !== null && (typeof from !== 'object' || typeof from.focus !== 'function')) throw typeError('open: from must be an element');
    opener = from ?? null;
    show(true);
    if (focus === 'sort') {
      select.focus();
    } else if (focus === 'type') {
      typeSelect.focus();
    } else {
      input.focus();
      if (typeof input.select === 'function') input.select();
    }
  }

  function close() {
    const hadFocus = typeof bar.contains === 'function' && doc.activeElement !== null && doc.activeElement !== undefined && bar.contains(doc.activeElement);
    const hadQuery = query !== '';
    input.value = '';
    query = '';
    if (hadQuery) onQuery('');
    if (filter.state().type !== 'all') sendType('all');
    if (sort.state().sort !== 'manual') sendSort('manual');
    show(false);
    const from = opener;
    opener = null;
    if (hadFocus) {
      // The focused control is hidden now: hand the focus back to what opened the bar (the Search button) while it is in the page and shown; else to the toolbar's
      // ⋯ button, the place the bar is opened from in the menu.
      if (from !== null && from.isConnected !== false && from.hidden !== true) {
        from.focus();
        return;
      }
      const more = doc.getElementById('more-button');
      if (more !== null && typeof more.focus === 'function') more.focus();
    }
  }
  closeButton.addEventListener('click', close);

  sort.onChange((s) => {
    if (select.value !== s.sort) select.value = s.sort;
    if (s.sort !== 'manual' && !isOpen) show(true);
  });
  filter.onChange((s) => {
    if (typeSelect.value !== s.type) typeSelect.value = s.type;
    if (s.type !== 'all' && !isOpen) show(true);
  });

  return Object.freeze({
    open,
    close,
    state: () => Object.freeze({ open: isOpen, query, type: typeSelect.value, sort: select.value }),
  });
}
