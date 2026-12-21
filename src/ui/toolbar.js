// The toolbar row (v1.3.2): "Active (n)", "＋ Event" (v1.4.0; inert until `setHandlers` gives it `onNewEvent`, as ＋ New is) and the ⋯ menu button, which
// follows the WAI-ARIA menu-button keys: a click and ArrowDown open the menu with the first item focused, ArrowUp with the last. The menu itself is the
// caller's (`onMore(anchor, { focus })`); with no handler nothing happens.
// No DOM at import. A caller's mistake is a TypeError naming the function and the argument, never a value.

/** Wire the toolbar; returns frozen { setHandlers({ onMore, onNewEvent }), render(counts) }. */
export function wireToolbar(doc) {
  const count = doc.getElementById('active-count');
  if (count === null) throw new TypeError('wireToolbar: the page has no #active-count');
  const more = doc.getElementById('more-button');
  if (more === null) throw new TypeError('wireToolbar: the page has no #more-button');
  const event = doc.getElementById('event-button');
  if (event === null) throw new TypeError('wireToolbar: the page has no #event-button');
  let onMore;
  let onNewEvent;
  event.addEventListener('click', () => {
    if (onNewEvent !== undefined) onNewEvent();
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
      onMore = handlers.onMore;
      onNewEvent = handlers.onNewEvent;
    },
    render(counts) {
      if (counts === null || typeof counts !== 'object' || !Number.isFinite(counts.active)) throw new TypeError('render: counts must hold the number active');
      const text = String(counts.active);
      if (count.textContent !== text) count.textContent = text;
    },
  });
}
