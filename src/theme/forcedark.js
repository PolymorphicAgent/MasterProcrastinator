// The theme mode of the page and Force Dark (roadmap section 5, "Force Dark", U6; v1.3.2, v1.6.1). A theme mode is 'dark' or 'light'. It is kept on
// `<html data-theme>`, which the rules of styles/tokens.css key on (`:root`'s `color-scheme` follows through CSS), and in the page's
// `<meta name="color-scheme">`: `dark` for a dark theme and `only light` for a light one. The declaration protects the dark themes from
// Chromium's forced dark under a dark system preference; under a light one that engine repaints every page whatever it declares. `isForcedDark`
// asks whether it does, and `fdBg`, `fdFg` and `fdText` choose colors that stay recognizable and readable after the repaint.
//
// What Chromium's forced dark does (measured, Chromium 156; `br` is `trunc((299r + 587g + 114b) / 1000)`): a background (also a gradient, a
// shadow, an outline) is repainted when `br > 205`; a text color when `br < 150`, judged alone; a border always, dimmed. A color it repaints
// keeps its hue, so dark text is painted light and very light backgrounds dark.
//
// No DOM at import: every function takes the document. No color literal (presets.js holds them). A caller's mistake is a TypeError that names the
// function and the argument, never a value.

import { contrastRatio, luminanceOf, rgbOf } from './color.js';
import { FORCED_BLACK, TEXT } from './presets.js';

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

// ---------- The probe ----------

/** The probe's styles: its own `only light`, so that only a forced repaint can make both system colors dark. */
const PROBE_STYLE = Object.freeze([
  ['display', 'none'],
  ['color-scheme', 'only light'],
  ['background-color', 'Canvas'],
  ['color', 'light-dark(white, black)'],
]);

/** Is this computed color dark: its first channel below 128? A value that can't be parsed is not. */
function isDarkValue(value) {
  const c = rgbOf(value);
  return c !== null && c[0] < 128;
}

/**
 * Does the browser repaint this page with its forced dark now? A `<div>` that declares `only light` is appended to `<html>`, read and removed:
 * forced dark turns both of its system colors dark. `false` without a window, under `forced-colors: active` (which turns one of the two dark) and
 * whenever the answer can't be read. Nothing stays in the page.
 */
export function isForcedDark(doc) {
  try {
    const view = doc.defaultView;
    if (!view || view.matchMedia('(forced-colors: active)').matches) return false;
    const probe = doc.createElement('div');
    for (const [name, value] of PROBE_STYLE) probe.style.setProperty(name, value);
    try {
      doc.documentElement.append(probe);
      const computed = view.getComputedStyle(probe);
      return isDarkValue(computed.backgroundColor) && isDarkValue(computed.color);
    } finally {
      probe.remove();
    }
  } catch {
    return false;
  }
}

// ---------- The three choices ----------

function channelsOf(fn, value) {
  const c = rgbOf(value);
  if (c === null) throw new TypeError(`${fn}: color must be a theme color`);
  return c;
}

/** `br` times 1000, in whole numbers, so that no rounding of fractions can move a channel. */
const weightOf = ([r, g, b]) => 299 * r + 587 * g + 114 * b;
const hexOf = (channels) => `#${channels.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** A background: the same string when the browser leaves it (`br <= 205`), else scaled down to 205, as `#rrggbb`: a light color stays light. */
export function fdBg(color) {
  const channels = channelsOf('fdBg', color);
  const weight = weightOf(channels);
  if (Math.trunc(weight / 1000) <= 205) return color;
  return hexOf(channels.map((c) => Math.floor((c * 205000) / weight)));
}

/**
 * The text color on `background`: white on one that the browser paints dark (`br > 205`), else white or forced black, whichever has the higher
 * contrast as painted.
 */
export function fdFg(background) {
  if (Math.trunc(weightOf(channelsOf('fdFg', background)) / 1000) > 205) return TEXT.white;
  return contrastRatio(TEXT.white, background) >= contrastRatio(FORCED_BLACK.painted, background) ? TEXT.white : FORCED_BLACK.set;
}

/**
 * A theme's text color: one that the browser would darken (`br < 150` and a relative luminance over 0.23) is mixed toward white until `br` is 150,
 * as `#rrggbb`; any other comes back as the same string.
 */
export function fdText(color) {
  const channels = channelsOf('fdText', color);
  const weight = weightOf(channels);
  if (weight >= 150000 || luminanceOf('fdText', color) <= 0.23) return color;
  return hexOf(channels.map((c) => c + Math.ceil(((255 - c) * (150000 - weight)) / (255000 - weight))));
}
