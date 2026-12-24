// src/theme/usercolor.js (v1.3.6, item 5; roadmap section 7): the one helper that puts a USER's color on an element. A card's strip, a swatch,
// the saved color tiles (v1.4.4), the chips (v1.5) and Force Dark (v1.6.1) change only this function.
//
//   applyUserColor(el, hex)        hex: a stored item color (#rgb or #rrggbb) or null
//   setUserColorsForced(forced)    the theme engine only: does the browser repaint the page with its forced dark?
//
// It sets `--c` to the color and `--on-c` to the text color that reaches 4.5:1 on it (`textOn`: white, else black), both with `style.setProperty`
// (never a `style` attribute string). `null` removes both, so the sheet's defaults apply (`--c: var(--primary)`, `--on-c: var(--on-primary)`).
// Anything else is a TypeError that names the function and never the value. The color's own value is never a literal here: it is data.
//
// While forcing (v1.6.1), `--c` is `fdBg(hex)` and `--on-c` is `fdFg` of that. Cards, chips and tiles are painted again only when their own color
// changes, and some are kept outside the document, so every element that carries a user color is remembered with its raw color (held weakly) and
// painted again when forcing starts or stops. The raw color is what the helper was given: nothing reads a color back from the page.

import { textOn } from './color.js';
import { fdBg, fdFg } from './forcedark.js';

const HEX_COLOR = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

/** Is this a stored item color: `#` and 3 or 6 hex digits? */
export function isUserColor(value) {
  return typeof value === 'string' && HEX_COLOR.test(value);
}

let forced = false;
/** element → `{ hex, ref }`: the raw color it was given and its entry in `refs`. */
const entries = new WeakMap();
/** A `WeakRef` to every element that carries a user color, so that they can be walked. */
const refs = new Set();
const collected = new FinalizationRegistry((ref) => refs.delete(ref));

function paint(el, hex) {
  const color = forced ? fdBg(hex) : hex;
  el.style.setProperty('--c', color);
  el.style.setProperty('--on-c', forced ? fdFg(color) : textOn(hex));
}

function remember(el, hex) {
  const entry = entries.get(el);
  if (entry !== undefined) {
    entry.hex = hex;
    return;
  }
  const ref = new WeakRef(el);
  entries.set(el, { hex, ref });
  refs.add(ref);
  collected.register(el, ref, ref);
}

function forget(el) {
  const entry = entries.get(el);
  if (entry === undefined) return;
  entries.delete(el);
  refs.delete(entry.ref);
  collected.unregister(entry.ref);
}

/** Put `hex` on `el` as `--c` and `--on-c`, or remove both for `null`. */
export function applyUserColor(el, hex) {
  if (el === null || typeof el !== 'object' || el.style === null || typeof el.style !== 'object' || typeof el.style.setProperty !== 'function') {
    throw new TypeError('applyUserColor: el must be an element');
  }
  if (hex === null) {
    forget(el);
    el.style.removeProperty('--c');
    el.style.removeProperty('--on-c');
    return;
  }
  if (!isUserColor(hex)) throw new TypeError('applyUserColor: hex must be a stored color (#rgb or #rrggbb) or null');
  remember(el, hex);
  paint(el, hex);
}

/** Paint every element that carries a user color for forcing (or not), once, when the value changes. The theme engine calls this. */
export function setUserColorsForced(value) {
  if (typeof value !== 'boolean') throw new TypeError('setUserColorsForced: forced must be a boolean');
  if (value === forced) return;
  forced = value;
  for (const ref of refs) {
    const el = ref.deref();
    if (el === undefined) refs.delete(ref);
    else paint(el, entries.get(el).hex);
  }
}
