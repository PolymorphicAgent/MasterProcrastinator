// src/theme/usercolor.js (v1.3.6, item 5; roadmap section 7): the one helper that puts a USER's color on an element. A card's strip, a swatch,
// and later the saved color tiles (v1.4.4), the chips (v1.5) and Force Dark (v1.6.1) change only this function.
//
//   applyUserColor(el, hex)   hex: a stored item color (#rgb or #rrggbb) or null
//
// It sets `--c` to the color and `--on-c` to the text color that reaches 4.5:1 on it (`textOn`: white, else black), both with `style.setProperty`
// (never a `style` attribute string). `null` removes both, so the sheet's defaults apply (`--c: var(--primary)`, `--on-c: var(--on-primary)`).
// Anything else is a TypeError that names the function and never the value. The color's own value is never a literal here: it is data.

import { textOn } from './engine.js';

const HEX_COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

/** Is this a stored item color: `#` and 3 or 6 hex digits? */
export function isUserColor(value) {
  return typeof value === 'string' && HEX_COLOR.test(value);
}

/** Put `hex` on `el` as `--c` and `--on-c`, or remove both for `null`. */
export function applyUserColor(el, hex) {
  if (el === null || typeof el !== 'object' || el.style === null || typeof el.style !== 'object' || typeof el.style.setProperty !== 'function') {
    throw new TypeError('applyUserColor: el must be an element');
  }
  if (hex === null) {
    el.style.removeProperty('--c');
    el.style.removeProperty('--on-c');
    return;
  }
  if (!isUserColor(hex)) throw new TypeError('applyUserColor: hex must be a stored color (#rgb or #rrggbb) or null');
  el.style.setProperty('--c', hex);
  el.style.setProperty('--on-c', textOn(hex));
}
