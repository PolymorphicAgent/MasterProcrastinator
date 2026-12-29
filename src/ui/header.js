// The header's buttons (v1.3.2): 🌗 answers from the start, "+ New" and the settings button answer once the boot is ready (`setHandlers`).
// **The header's room** (v2.0.0, R1-8-1): the header is sticky over the top of the page, so its height, measured live (it wraps on a narrow page and grows with
// the text size), is set as `--header-room` on the root; styles/layout.css makes it the page's `scroll-padding-top`, and a focused box scrolls clear of it.
// The value is a constructed sheet of the page's own, never an inline style of <html>: that one is the theme engine's, and a preview must leave it as it was.
// No DOM at import. A caller's mistake is a TypeError naming the function and the argument, never a value.

/** Kept free below the header's own height: a focus ring is drawn outside its box. */
const ROOM_PX = 6;

/** Keep `--header-room` at the header's height plus `ROOM_PX`. Where there is nothing to measure or write with, layout.css's fallback stands. */
function keepHeaderRoom(doc) {
  const header = doc.querySelector?.('.app-header');
  const view = doc.defaultView;
  if (header === null || header === undefined || typeof view?.ResizeObserver !== 'function' || typeof view.CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in doc)) return;
  const sheet = new view.CSSStyleSheet();
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  new view.ResizeObserver(() => {
    const { height } = header.getBoundingClientRect();
    if (Number.isFinite(height) && height > 0) sheet.replaceSync(`:root { --header-room: ${Math.ceil(height + ROOM_PX)}px; }`);
  }).observe(header);
}

function buttonOf(doc, fn, id) {
  const el = doc.getElementById(id);
  if (el === null) throw new TypeError(`${fn}: the page has no #${id}`);
  return el;
}

function handlerOf(fn, name, value) {
  if (value !== undefined && typeof value !== 'function') throw new TypeError(`${fn}: ${name} must be a function or undefined`);
  return value;
}

/**
 * Wire the header: #theme-button calls `onToggleTheme()` at once; #new-button and #settings-button call the handlers given to `setHandlers` later
 * (each a function or undefined, called with no argument; a click with no handler does nothing). Returns frozen { setHandlers }.
 */
export function wireHeader(doc, { onToggleTheme } = {}) {
  if (typeof onToggleTheme !== 'function') throw new TypeError('wireHeader: onToggleTheme must be a function');
  const theme = buttonOf(doc, 'wireHeader', 'theme-button');
  const add = buttonOf(doc, 'wireHeader', 'new-button');
  const settings = buttonOf(doc, 'wireHeader', 'settings-button');
  keepHeaderRoom(doc);
  let onNew;
  let onSettings;
  theme.addEventListener('click', () => onToggleTheme());
  add.addEventListener('click', () => {
    if (onNew !== undefined) onNew();
  });
  settings.addEventListener('click', () => {
    if (onSettings !== undefined) onSettings();
  });
  return Object.freeze({
    setHandlers(handlers = {}) {
      const nextNew = handlerOf('setHandlers', 'onNew', handlers.onNew);
      const nextSettings = handlerOf('setHandlers', 'onSettings', handlers.onSettings);
      onNew = nextNew;
      onSettings = nextSettings;
    },
  });
}
