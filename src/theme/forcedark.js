// The theme mode of the page and Force Dark, basic (roadmap section 5, "Force Dark", U6; v1.3.2). A theme mode is 'dark' or 'light'. It is kept on
// `<html data-theme>`, which the rules of styles/tokens.css key on (`:root`'s `color-scheme` follows through CSS), and in the page's
// `<meta name="color-scheme">`: `dark` for a dark theme and `only light` for a light one. The declaration protects the dark themes from
// Chromium's forced dark; it does not stop that engine from darkening a light page (v1.6.1's probe and fallback do).
//
// No DOM at import: every function takes the document. A caller's mistake is a TypeError that names the function and the argument, never a value.

export const THEME_MODES = Object.freeze(['dark', 'light']);

function checkMode(fn, mode) {
  if (typeof mode !== 'string' || !THEME_MODES.includes(mode)) throw new TypeError(`${fn}: mode must be 'dark' or 'light'`);
}

/** The `color-scheme` a mode declares: `dark` for 'dark', `only light` for 'light'. */
export function colorSchemeOf(mode) {
  checkMode('colorSchemeOf', mode);
  return mode === 'dark' ? 'dark' : 'only light';
}

/**
 * Put `mode` on the page: `data-theme` on the root element and the `content` of `meta[name="color-scheme"]`. A mode outside THEME_MODES or a page
 * without that meta is a TypeError, checked before anything is changed. Returns undefined.
 */
export function applyThemeMode(doc, mode) {
  checkMode('applyThemeMode', mode);
  if (doc === null || typeof doc !== 'object' || typeof doc.querySelector !== 'function' || doc.documentElement === null || typeof doc.documentElement !== 'object') {
    throw new TypeError('applyThemeMode: doc must be a document');
  }
  const meta = doc.querySelector('meta[name="color-scheme"]');
  if (meta === null || meta === undefined) throw new TypeError('applyThemeMode: the page has no meta[name="color-scheme"]');
  doc.documentElement.dataset.theme = mode;
  meta.content = colorSchemeOf(mode);
}
