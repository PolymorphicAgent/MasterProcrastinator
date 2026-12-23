// The toolbar row (v1.3.2): "Active (n)", "＋ Event" (v1.4.0; inert until `setHandlers` gives it `onNewEvent`, as ＋ New is) and the ⋯ menu button, which
// follows the WAI-ARIA menu-button keys: a click and ArrowDown open the menu with the first item focused, ArrowUp with the last. The menu itself is the
// caller's (`onMore(anchor, { focus })`); with no handler nothing happens.
// v1.4.3 (item 8): "🔍 Search" (`#search-button`, `hidden` in the markup until the page shows it: `setSearchShown(on)`) and "☑ Select" (`#select-button`,
// `aria-pressed`: `setSelectPressed(on)`) are static markup too; each is inert until `setHandlers` gives it `onSearch(button)` or `onSelect()`. Neither writes anything
// here: the caller's handlers do the work.
// v1.5.0 (item 8): the List | Calendar switch (`#view-list` and `#view-calendar` in `#view-switch`, static markup between the h2 and the tools) is wired here too: inert
// until `setHandlers` gives it `onView(view)`, which gets 'list' or 'calendar'. `setView(view)` shows a view: `#app`'s `data-view` (the styles show and hide by it)
// and both buttons' `aria-pressed`; it works at any time and calls nothing.
// No DOM at import. A caller's mistake is a TypeError naming the function and the argument, never a value.

import { VIEW_CHOICES } from '../core/schema.js';

/**
 * Wire the toolbar; returns frozen { setHandlers({ onMore, onNewEvent, onSelect, onSearch, onView }), render(counts), setSearchShown(on), setSelectPressed(on),
 * setView(view) }. `onSearch` is called with the Search button (the search bar's opener, so its Close can give the focus back), `onView` with the pressed view.
 */
export function wireToolbar(doc) {
  const count = doc.getElementById('active-count');
  if (count === null) throw new TypeError('wireToolbar: the page has no #active-count');
  const more = doc.getElementById('more-button');
  if (more === null) throw new TypeError('wireToolbar: the page has no #more-button');
  const event = doc.getElementById('event-button');
  if (event === null) throw new TypeError('wireToolbar: the page has no #event-button');
  const select = doc.getElementById('select-button');
  if (select === null) throw new TypeError('wireToolbar: the page has no #select-button');
  const search = doc.getElementById('search-button');
  if (search === null) throw new TypeError('wireToolbar: the page has no #search-button');
  const app = doc.getElementById('app');
  if (app === null) throw new TypeError('wireToolbar: the page has no #app');
  const views = VIEW_CHOICES.map((view) => {
    const button = doc.getElementById(`view-${view}`);
    if (button === null) throw new TypeError(`wireToolbar: the page has no #view-${view}`);
    return [view, button];
  });
  let onMore;
  let onNewEvent;
  let onSelect;
  let onSearch;
  let onView;
  for (const [view, button] of views) {
    button.addEventListener('click', () => {
      if (onView !== undefined) onView(view);
    });
  }
  event.addEventListener('click', () => {
    if (onNewEvent !== undefined) onNewEvent();
  });
  select.addEventListener('click', () => {
    if (onSelect !== undefined) onSelect();
  });
  search.addEventListener('click', () => {
    if (onSearch !== undefined) onSearch(search);
  });
  const open = (focus) => {
    if (onMore !== undefined) onMore(more, { focus });
  };
  more.addEventListener('click', () => open('first'));
  more.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (onMore === undefined) return;
    e.preventDefault();
    open(e.key === 'ArrowDown' ? 'first' : 'last');
  });
  return Object.freeze({
    setHandlers(handlers = {}) {
      if (handlers.onMore !== undefined && typeof handlers.onMore !== 'function') throw new TypeError('setHandlers: onMore must be a function or undefined');
      if (handlers.onNewEvent !== undefined && typeof handlers.onNewEvent !== 'function') throw new TypeError('setHandlers: onNewEvent must be a function or undefined');
      if (handlers.onSelect !== undefined && typeof handlers.onSelect !== 'function') throw new TypeError('setHandlers: onSelect must be a function or undefined');
      if (handlers.onSearch !== undefined && typeof handlers.onSearch !== 'function') throw new TypeError('setHandlers: onSearch must be a function or undefined');
      if (handlers.onView !== undefined && typeof handlers.onView !== 'function') throw new TypeError('setHandlers: onView must be a function or undefined');
      onMore = handlers.onMore;
      onNewEvent = handlers.onNewEvent;
      onSelect = handlers.onSelect;
      onSearch = handlers.onSearch;
      onView = handlers.onView;
    },
    /** Show a view: `#app[data-view]` and the switch's pressed button. */
    setView(view) {
      if (!VIEW_CHOICES.includes(view)) throw new TypeError(`setView: view must be one of ${VIEW_CHOICES.join(', ')}`);
      if (app.getAttribute('data-view') !== view) app.setAttribute('data-view', view);
      for (const [name, button] of views) {
        const value = name === view ? 'true' : 'false';
        if (button.getAttribute('aria-pressed') !== value) button.setAttribute('aria-pressed', value);
      }
    },
    /** Show or hide 🔍 Search (the toolbar Search setting). */
    setSearchShown(on) {
      if (typeof on !== 'boolean') throw new TypeError('setSearchShown: on must be a boolean');
      if (search.hidden !== !on) search.hidden = !on;
    },
    /** ☑ Select's pressed state: on while select mode is. */
    setSelectPressed(on) {
      if (typeof on !== 'boolean') throw new TypeError('setSelectPressed: on must be a boolean');
      const value = on ? 'true' : 'false';
      if (select.getAttribute('aria-pressed') !== value) select.setAttribute('aria-pressed', value);
    },
    render(counts) {
      if (counts === null || typeof counts !== 'object' || !Number.isFinite(counts.active)) throw new TypeError('render: counts must hold the number active');
      const text = String(counts.active);
      if (count.textContent !== text) count.textContent = text;
    },
  });
}
