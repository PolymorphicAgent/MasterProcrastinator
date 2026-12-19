// src/ui/searchbar.js (v1.3.6, item 11; roadmap section 5, F3's `.searchbar`): the search bar of the list, with the sort select.
//
//   const bar = createSearchBar(document, { sort, onQuery });
//   bar.open('search' | 'sort')   shows the bar and focuses the field (and selects its text) or the select
//   bar.close()                   F3's closeSearch: clears the query, returns the sort to manual (a write when it changes) and hides the bar
//   bar.state()                   frozen { open, query, sort } (`query` trimmed)
//
// `sort` is the sort control of src/ui/sort.js (the bar reads only its `state`, `change` and `onChange`, so the list may pass a wrapper that
// defers a followed change during a drag, item 19). `onQuery(query)` is called with the trimmed text at every `input` event, with no debounce,
// and with '' when Close clears a query. The select shows the effective sort at all times (B27) and follows the control. The bar is open at load
// when the sort is not `manual`, so a stored sort is never hidden; a followed change to a non-manual sort opens it and focuses nothing, and a
// followed change to `manual` leaves it as it is. A failed save of a sort change shows SORT_NOT_SAVED as an error toast.
//
// Every text goes in with `textContent` or as an attribute value. The bar is inserted right after `#toolbar`, so nothing above it or in the
// toolbar row moves (U7). No log, no storage word, no color.

import { createSelect } from './select.js';
import { SORT_NOT_SAVED } from './sort.js';
import { showToast } from './toasts.js';

export const SORT_OPTIONS = Object.freeze([
  Object.freeze({ value: 'manual', label: 'Manual order' }),
  Object.freeze({ value: 'dueAsc', label: 'Due date, soonest first' }),
  Object.freeze({ value: 'dueDesc', label: 'Due date, latest first' }),
  Object.freeze({ value: 'title', label: 'Title A\u2013Z' }),
]);

const typeError = (what) => new TypeError(`createSearchBar: ${what}`);
const throwLater = (err) => setTimeout(() => { throw err; });

export function createSearchBar(doc, options = {}) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function' || typeof doc.getElementById !== 'function') {
    throw typeError('doc must be a document');
  }
  if (options === null || typeof options !== 'object') throw typeError('options must be an object');
  const { sort, onQuery } = options;
  if (sort === null || typeof sort !== 'object' || ['state', 'change', 'onChange'].some((n) => typeof sort[n] !== 'function')) {
    throw typeError('sort must have state, change and onChange');
  }
  if (typeof onQuery !== 'function') throw typeError('onQuery must be a function');
  const toolbar = doc.getElementById('toolbar');
  if (toolbar === null) throw typeError('the page has no #toolbar');
  const start = sort.state();
  if (start === null || typeof start !== 'object' || !SORT_OPTIONS.some((o) => o.value === start.sort)) throw typeError('sort.state() must give a sort');

  // From here on the DOM is used.
  const bar = doc.createElement('div');
  bar.id = 'search-bar';
  bar.className = 'searchbar';
  bar.setAttribute('role', 'search');

  const input = doc.createElement('input');
  input.id = 'search-input';
  input.type = 'search';
  input.setAttribute('aria-label', 'Search tasks');
  input.setAttribute('placeholder', 'Search tasks\u2026');
  input.setAttribute('autocomplete', 'off');

  let query = '';
  let isOpen = false;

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

  bar.append(input, select, closeButton);
  toolbar.after(bar);

  function show(open) {
    isOpen = open;
    bar.hidden = !open;
  }
  show(start.sort !== 'manual');

  input.addEventListener('input', () => {
    query = String(input.value).trim();
    onQuery(query);
  });

  function open(focus = 'search') {
    if (focus !== 'search' && focus !== 'sort') throw typeError('open: focus must be search or sort');
    show(true);
    if (focus === 'sort') {
      select.focus();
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
    if (sort.state().sort !== 'manual') sendSort('manual');
    show(false);
    if (hadFocus) {
      // The focused control is hidden now: hand the focus to the toolbar's ⋯ button, the place the bar was opened from.
      const more = doc.getElementById('more-button');
      if (more !== null && typeof more.focus === 'function') more.focus();
    }
  }
  closeButton.addEventListener('click', close);

  sort.onChange((s) => {
    if (select.value !== s.sort) select.value = s.sort;
    if (s.sort !== 'manual' && !isOpen) show(true);
  });

  return Object.freeze({
    open,
    close,
    state: () => Object.freeze({ open: isOpen, query, sort: select.value }),
  });
}
