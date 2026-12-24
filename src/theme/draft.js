// src/theme/draft.js (v1.6.0, item 3; roadmap section 4.7): the theme editor's draft, as data, and the math of its controls. Pure.
//
// A draft is `{ vars, particles, shadow }`, frozen, and exactly what a save stores: all eleven theme variables as lower-case `#rrggbb`, the
// four particle numbers, and `shadow`, a string or null. `draftOf(theme)` makes it when a theme is loaded, not when it is saved, so what the
// preview shows is what is stored. Why `#rrggbb` only: classic's color input shows black for every other form of a color, and its next save
// would store that black.
//
//   hexToHsl(hex), hslToHex(h, s, l)   classic's functions (js/themeSystem.js), with the hue taken modulo 360 (classic gives black at 360)
//   hexOf(color)                       a theme color of any form as `#rrggbb`, its alpha dropped; null for anything else
//   draftOf(theme), sameLook(a, b)     the draft of a theme the engine gave; whether two drafts hold the same values
//   shadowAt(x, y, hex)                the shadow of the picker's dot at (x, y) of a 200 by 200 box: js/shadowPicker.js' math
//   pointOf(shadow), shadowColorOf(shadow), recolor(shadow, hex), isPickerShadow(shadow)   the way back from a stored shadow
//
// It never touches storage, the DOM or the clock and holds no color literal (presets.js has them). A caller's mistake is a TypeError that
// names the function and the argument, never a value.

import { THEME_VARS, isThemeShadow } from '../core/themeschema.js';
import { rgbOf } from './engine.js';
import { DEFAULT_DARK, DEFAULT_LIGHT, TEXT, presetById } from './presets.js';

const MIDNIGHT = presetById(DEFAULT_DARK);
const SOFT_LIGHT = presetById(DEFAULT_LIGHT);

/** The particle numbers of a draft, in classic's order. */
export const PARTICLE_FIELDS = Object.freeze(['h', 's', 'l', 'opacity']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (fn, what) => new TypeError(`${fn}: ${what}`);

// ---------- Colors ----------

const SIX_DIGITS = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i;
const toHex = (channels) => `#${channels.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;

/** Classic's `hexToHsl`: `{ h, s, l }`, `h` from 0 up to 360, `s` and `l` 0 to 1; all 0 for a text that is not six hex digits. */
export function hexToHsl(hex) {
  const m = SIX_DIGITS.exec(hex);
  if (m === null) return { h: 0, s: 0, l: 0 };
  const [r, g, b] = m.slice(1).map((d) => parseInt(d, 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}

/** Classic's `hslToHex`, with `h` modulo 360. */
export function hslToHex(h, s, l) {
  if (![h, s, l].every(Number.isFinite)) throw fail('hslToHex', 'h, s and l must be finite numbers');
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = l - c / 2;
  const sectors = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]];
  return toHex(sectors[Math.floor(hue / 60)].map((n) => (n + m) * 255));
}

/** A theme color of any form (`isThemeColor`) as lower-case `#rrggbb`, its alpha dropped; `null` for anything else. */
export function hexOf(color) {
  const rgb = rgbOf(color);
  return rgb === null ? null : toHex(rgb);
}

function hexArg(fn, value) {
  const hex = hexOf(value);
  if (hex === null) throw fail(fn, 'hex must be a theme color');
  return hex;
}

// ---------- The draft ----------

/**
 * The draft of a theme as the engine gives it (a preset or an entry of `customThemesOf`). A variable it lacks is the one of its mode's
 * preset, which is what the page shows then. The particle numbers stay exactly as they are, but a hue of 360 is 0 (the same color, and
 * classic shows 360 as black). The shadow stays as it is, in whatever form.
 */
export function draftOf(theme) {
  if (!isObject(theme) || !isObject(theme.vars) || !isObject(theme.particles)) throw fail('draftOf', 'theme must be a theme');
  const base = theme.mode === 'light' ? SOFT_LIGHT : MIDNIGHT;
  const vars = {};
  for (const name of THEME_VARS) vars[name] = hexOf(Object.hasOwn(theme.vars, name) ? theme.vars[name] : null) ?? hexOf(base.vars[name]);
  const particles = {};
  for (const field of PARTICLE_FIELDS) particles[field] = theme.particles[field];
  if (particles.h === 360) particles.h = 0;
  return Object.freeze({ vars: Object.freeze(vars), particles: Object.freeze(particles), shadow: theme.shadow ?? null });
}

/** Whether two drafts hold the same values. */
export function sameLook(a, b) {
  return a.shadow === b.shadow && THEME_VARS.every((name) => a.vars[name] === b.vars[name])
    && PARTICLE_FIELDS.every((field) => a.particles[field] === b.particles[field]);
}

// ---------- The shadow and the picker's dot ----------

const CENTER = 100;
const RADIUS = 92;
/** Units of the picker's box in one pixel of shadow offset. */
const STEP = 5;
const DEFAULT_POINT = Object.freeze({ x: CENTER, y: CENTER + 4 * STEP });
const ALPHA = '44';
const PARTS_RE = /^(inset )?((?:-?\d+(?:\.\d+)?(?:px)? ){2,4})(\S.*)$/;

/** (dx, dy) from the center, moved to the circle's edge when it lies outside, and its distance. */
function clampToCircle(dx, dy) {
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist <= RADIUS) return { nx: dx, ny: dy, dist };
  return { nx: dx * (RADIUS / dist), ny: dy * (RADIUS / dist), dist: RADIUS };
}

const blurAt = (dist) => 12 + Math.round(dist / 10);

/** `{ inset, lengths, color }` of a valid shadow; `lengths` holds the x and y offsets, then the blur and the spread when it has them. */
function partsOf(fn, shadow) {
  if (!isThemeShadow(shadow)) throw fail(fn, 'shadow must be a theme shadow or null');
  const [, inset, lengths, color] = PARTS_RE.exec(shadow);
  return { inset: inset !== undefined, lengths: lengths.trim().split(' ').map(parseFloat), color };
}

/** The shadow of the dot at (x, y) in the picker's box of 200 by 200, clamped to its circle, in the color `hex`. */
export function shadowAt(x, y, hex) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw fail('shadowAt', 'x and y must be finite numbers');
  const { nx, ny, dist } = clampToCircle(x - CENTER, y - CENTER);
  return `${Math.round(nx / STEP)}px ${Math.round(ny / STEP)}px ${blurAt(dist)}px ${hexArg('shadowAt', hex)}${ALPHA}`;
}

/** Where the dot stands for a stored shadow (its offsets, clamped to the circle), or for the default one (`null`). */
export function pointOf(shadow) {
  if (shadow === null) return DEFAULT_POINT;
  const [ox, oy] = partsOf('pointOf', shadow).lengths;
  const { nx, ny } = clampToCircle(ox * STEP, oy * STEP);
  return Object.freeze({ x: CENTER + nx, y: CENTER + ny });
}

/** What the picker's color input shows for a stored shadow: its color as `#rrggbb`; black, classic's default, for `null`. */
export function shadowColorOf(shadow) {
  return shadow === null ? TEXT.black : hexOf(partsOf('shadowColorOf', shadow).color);
}

/**
 * The shadow in another color: its lengths (and `inset`) stay as they are; `null` gives the default dot's. A shadow whose lengths are so long
 * that it would pass the 64 characters of a theme value with the new color becomes the one of its dot, so the result is always valid.
 */
export function recolor(shadow, hex) {
  const color = `${hexArg('recolor', hex)}${ALPHA}`;
  if (shadow !== null) {
    const kept = shadow.slice(0, shadow.length - partsOf('recolor', shadow).color.length) + color;
    if (isThemeShadow(kept)) return kept;
  }
  const { x, y } = pointOf(shadow);
  return shadowAt(x, y, hex);
}

/**
 * Whether the picker's dot can stand for `shadow`: no `inset`, no spread, whole offsets that a point of the circle rounds to, and a blur
 * within 1 px of the one that dot gives (a whole offset lost up to half a pixel, so the exact blur would miss shadows the picker made).
 */
export function isPickerShadow(shadow) {
  if (shadow === null) return false;
  const { inset, lengths } = partsOf('isPickerShadow', shadow);
  if (inset || lengths.length !== 3) return false;
  const [ox, oy, blur] = lengths;
  if (!Number.isInteger(ox) || !Number.isInteger(oy)) return false;
  const nearest = (offset) => Math.max(0, Math.abs(offset) - 0.5) * STEP;
  if (Math.hypot(nearest(ox), nearest(oy)) > RADIUS) return false;
  return Math.abs(blur - blurAt(clampToCircle(ox * STEP, oy * STEP).dist)) <= 1;
}
