// The shell (roadmap section 3, `ui/shell`; v1.3.2): the header, the progress, the toolbar row and the footer are static markup in the page (so
// nothing is inserted above the toolbar after the first paint, U7); this module fills their text and wires their handlers. 🌗 works from the start;
// "+ New", "+ Event", the settings button, ⋯ and (v1.5.0) the List | Calendar switch answer only after `ready` (on a page that never gets ready the banner says why, and a button that opened a
// feature of a store that isn't there would mislead). No DOM at import; reads the store's item views only and touches no storage.

import { countsOf, renderProgress, startToday } from './progress.js';
import { wireHeader } from './header.js';
import { wireToolbar } from './toolbar.js';

const SHELL_IDS = Object.freeze([
  'new-button', 'event-button', 'theme-button', 'settings-button', 'top-progress-fill', 'progress-text', 'progress-bar', 'progress-fill', 'today', 'toolbar',
  'active-count', 'more-button', 'toasts', 'select-button', 'search-button', 'app', 'view-list', 'view-calendar', 'feedback-button',
]);

/**
 * Check that the page holds every id of the shell (a TypeError naming the first missing one), wire the header, the toolbar and the date, and return
 * frozen { render(views, now), ready({ onNew, onNewEvent, onSettings, onMore, onSelect, onSearch, onView }), setSearchShown(on), setSelectPressed(on), setView(view) }.
 * v1.4.3 (item 8): ☑ Select and 🔍 Search answer only from `ready` too; `setSearchShown` shows or hides the Search button (the toolbar Search setting) and
 * `setSelectPressed` sets ☑ Select's `aria-pressed`; both work at any time (static markup, no handler involved).
 * v1.9.0 (item 4): the footer's Send feedback calls `onFeedback` from the start, like 🌗: the form needs no store.
 * v1.5.0 (item 8): the switch answers from `ready` with `onView(view)`; `setView(view)` sets `#app[data-view]` and both `aria-pressed`, at any time.
 */
export function createShell(doc, { onToggleTheme, onFeedback } = {}) {
  for (const id of SHELL_IDS) {
    if (doc.getElementById(id) === null) throw new TypeError(`createShell: the page has no #${id}`);
  }
  if (onFeedback !== undefined && typeof onFeedback !== 'function') throw new TypeError('createShell: onFeedback must be a function or undefined');
  const header = wireHeader(doc, { onToggleTheme });
  if (onFeedback !== undefined) doc.getElementById('feedback-button').addEventListener('click', () => { onFeedback(); });
  const toolbar = wireToolbar(doc);
  startToday(doc);
  let isReady = false;
  return Object.freeze({
    render(views, now) {
      const counts = countsOf(views, now);
      renderProgress(doc, counts);
      toolbar.render(counts);
    },
    ready({ onNew, onNewEvent, onSettings, onMore, onSelect, onSearch, onView } = {}) {
      if (isReady) throw new TypeError('ready: the shell is ready already');
      for (const [name, value] of [['onNew', onNew], ['onNewEvent', onNewEvent], ['onSettings', onSettings], ['onMore', onMore], ['onSelect', onSelect], ['onSearch', onSearch], ['onView', onView]]) {
        if (value !== undefined && typeof value !== 'function') throw new TypeError(`ready: ${name} must be a function or undefined`);
      }
      isReady = true;
      header.setHandlers({ onNew, onSettings });
      toolbar.setHandlers({ onMore, onNewEvent, onSelect, onSearch, onView });
    },
    setSearchShown(on) {
      toolbar.setSearchShown(on);
    },
    setSelectPressed(on) {
      toolbar.setSelectPressed(on);
    },
    setView(view) {
      toolbar.setView(view);
    },
  });
}
