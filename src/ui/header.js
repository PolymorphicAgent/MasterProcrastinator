// The header's buttons (v1.3.2): 🌗 answers from the start, "+ New" and the settings button answer once the boot is ready (`setHandlers`).
// No DOM at import. A caller's mistake is a TypeError naming the function and the argument, never a value.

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
