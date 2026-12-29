// src/core/themeschema.js (v1.2.5, roadmap §4.7, §4.12, §7 v1.2.5): the rules a theme's values must pass before the new app
// applies them or stores them from a file.
//
// What it is: pure validators and two builders. `isThemeColor`, `isThemeShadow`, `isThemeVarName`, `isThemeValue` and
// `isParticleValue` each take any value and answer a boolean; `themeView(raw)` is what the theme engine (v1.3.3) and the theme editor
// (v1.6.0) read (only the values that pass, with the names of everything that was left out); `cleanImportedTheme(raw)` is the
// theme the import stores (a value that is invalid is skipped by not storing it). `THEME_VARS` and `PRESET_THEME_IDS` follow
// classic's `DEFAULT_CSS_VARS` and `PRESET_THEMES` in `js/themeSystem.js` (a unit test reads them from there).
//
// The grammar is fixed and needs no DOM (`CSS.supports` is not available to `src/core/`): a color is hex (3, 4, 6 or 8
// digits) or `rgb()`, `rgba()`, `hsl()`, `hsla()` with commas; a shadow is one `inset`-optional box-shadow of lengths and a
// color. No named color, no `var(`, no `calc(`, no space-separated syntax, and, before the grammar, no `url(` or
// `image-set(` in any letter case (§4.7), so the explicit rule holds even if the grammar is ever widened. A value is at
// most 64 characters.
//
// What it must never do: import anything, touch storage, the DOM, the clock, the network or the console; throw for a value it
// is asked about (a caller's mistake in `themeView` is the one TypeError); write anything back (a view is never written);
// recurse over data or walk a theme deeper than its own members; copy a field with Object.assign (a key named `__proto__`
// stays data); put a stored value in an error message.

export const THEME_VARS = Object.freeze([
  '--bg', '--text', '--surface', '--surface-2', '--link', '--muted', '--primary', '--primary-500', '--accent', '--ring',
  '--border',
]);

export const PRESET_THEME_IDS = Object.freeze([
  'midnight', 'soft-light', 'solar-warm', 'ocean-depths', 'forest-night', 'rose-garden', 'cyberpunk', 'coffee-house',
  'arctic-frost', 'high-contrast',
]);

export const THEME_VALUE_MAX = 64;
export const THEME_ID_MAX = 200;
export const THEME_VAR_NAME_MAX = 40;
export const THEME_VAR_NAME_RE = /^--[a-z0-9]+(?:-[a-z0-9]+)*$/;

const NAME_MAX = 200;
const FALLBACK_NAME = 'Imported theme';
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);
const KNOWN_VARS = new Set(THEME_VARS);
const PARTICLE_FIELDS = Object.freeze(['h', 's', 'l', 'opacity']);

// The explicit rule of §4.7: applied before any grammar.
const BANNED_FUNCTIONS = /(?:url|image-set)\s*\(/i;

const NUM = '\\d+(?:\\.\\d+)?';
const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE = new RegExp(`^rgba?\\( *(${NUM})(%?) *, *(${NUM})(%?) *, *(${NUM})(%?)(?: *, *(${NUM})(%?))? *\\)$`, 'i');
const HSL_RE = new RegExp(`^hsla?\\( *(${NUM})(?:deg)? *, *(${NUM})% *, *(${NUM})%(?: *, *(${NUM})(%?))? *\\)$`, 'i');
const LENGTH = '(?:0|-?\\d+(?:\\.\\d+)?px)';
const BLUR = '(?:0|\\d+(?:\\.\\d+)?px)';
const SHADOW_RE = new RegExp(`^(?:inset )?${LENGTH} ${LENGTH}(?: ${BLUR}(?: ${LENGTH})?)? (\\S.*)$`);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function defineData(obj, key, value) {
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
}

function alphaOk(num, pct) {
  const n = Number(num);
  return pct === '%' ? n <= 100 : n <= 1;
}

/** A color: hex, rgb()/rgba() or hsl()/hsla() with commas (the grammar above); never a named color. */
export function isThemeColor(v) {
  if (typeof v !== 'string' || v.length < 1 || v.length > THEME_VALUE_MAX) return false;
  if (BANNED_FUNCTIONS.test(v)) return false;
  if (HEX_RE.test(v)) return true;
  let m = RGB_RE.exec(v);
  if (m !== null) {
    const pct = m[2];
    if (m[4] !== pct || m[6] !== pct) return false;
    const limit = pct === '%' ? 100 : 255;
    if (Number(m[1]) > limit || Number(m[3]) > limit || Number(m[5]) > limit) return false;
    return m[7] === undefined || alphaOk(m[7], m[8]);
  }
  m = HSL_RE.exec(v);
  if (m !== null) {
    if (Number(m[2]) > 100 || Number(m[3]) > 100) return false;
    return m[4] === undefined || alphaOk(m[4], m[5]);
  }
  return false;
}

/** One box-shadow: `[inset ]x y[ blur[ spread]] color`, single spaces, no comma list. */
export function isThemeShadow(v) {
  if (typeof v !== 'string' || v.length < 1 || v.length > THEME_VALUE_MAX) return false;
  if (BANNED_FUNCTIONS.test(v)) return false;
  const m = SHADOW_RE.exec(v);
  return m !== null && isThemeColor(m[1]);
}

/** A custom property name: `--` and lowercase words joined by hyphens, at most 40 characters. */
export function isThemeVarName(name) {
  return typeof name === 'string' && name.length <= THEME_VAR_NAME_MAX && THEME_VAR_NAME_RE.test(name);
}

/** A known variable takes a color; any other well-formed name (a later build's variable) takes a color or a shadow. */
export function isThemeValue(name, v) {
  if (typeof name !== 'string') return false;
  if (KNOWN_VARS.has(name)) return isThemeColor(v);
  if (!isThemeVarName(name)) return false;
  return isThemeColor(v) || isThemeShadow(v);
}

/** `h` 0 to 360; `s`, `l` and `opacity` 0 to 1; each a finite number. */
export function isParticleValue(field, v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (field === 'h') return v >= 0 && v <= 360;
  if (field === 's' || field === 'l' || field === 'opacity') return v >= 0 && v <= 1;
  return false;
}

const isThemeId = (v) => typeof v === 'string' && v.length >= 1 && v.length <= THEME_ID_MAX;
const has = (obj, key) => Object.hasOwn(obj, key) && obj[key] !== undefined;

/**
 * What the theme engine and the editor read: only the values that pass, in a frozen object, and `skipped`, the sorted
 * names of everything present and not taken. Never writes anything back. A TypeError when `raw` isn't an object.
 */
export function themeView(raw) {
  if (!isObject(raw)) throw new TypeError('themeView: raw must be an object');
  const skipped = [];

  const vars = {};
  if (has(raw, 'vars')) {
    if (isObject(raw.vars)) {
      const src = raw.vars;
      for (const name of THEME_VARS) {
        if (Object.hasOwn(src, name) && isThemeValue(name, src[name])) defineData(vars, name, src[name]);
      }
      for (const name of Object.keys(src)) {
        if (!KNOWN_VARS.has(name) || !Object.hasOwn(vars, name)) skipped.push(`vars.${name}`);
      }
    } else {
      skipped.push('vars');
    }
  }

  const particles = {};
  if (has(raw, 'particles')) {
    if (isObject(raw.particles)) {
      const src = raw.particles;
      for (const field of PARTICLE_FIELDS) {
        if (Object.hasOwn(src, field) && isParticleValue(field, src[field])) defineData(particles, field, src[field]);
      }
      for (const field of Object.keys(src)) {
        if (!PARTICLE_FIELDS.includes(field) || !Object.hasOwn(particles, field)) skipped.push(`particles.${field}`);
      }
    } else {
      skipped.push('particles');
    }
  }

  let shadow = null;
  if (has(raw, 'shadow')) {
    if (isThemeShadow(raw.shadow)) shadow = raw.shadow;
    else skipped.push('shadow');
  }

  skipped.sort();
  return Object.freeze({
    id: isThemeId(raw.id) && Object.hasOwn(raw, 'id') ? raw.id : null,
    name: Object.hasOwn(raw, 'name') && typeof raw.name === 'string' ? raw.name : '',
    vars: Object.freeze(vars),
    particles: Object.freeze(particles),
    shadow,
    skipped: Object.freeze(skipped),
  });
}

/**
 * The theme an import stores: a new plain object with every own key of `raw` in order (the reserved keys never copied), the
 * invalid values left out (see the header), unknown top-level fields kept as parsed, `isPreset: false`, a `name` that is not a string, is
 * over 200 characters or is empty after `trim()` replaced by 'Imported theme' in its place, a `description` that is not a string left out.
 * A theme without `vars` gets an empty one, as its
 * last key: classic reads `theme.vars['--bg']` of every stored theme at each load and throws without it (v1.6.0, B39). `null` when `raw`
 * isn't an object or has no valid `id`.
 */
export function cleanImportedTheme(raw) {
  if (!isObject(raw)) return null;
  if (!Object.hasOwn(raw, 'id') || !isThemeId(raw.id)) return null;
  const out = {};
  let hasName = false;
  let hasPreset = false;
  for (const key of Object.keys(raw)) {
    if (RESERVED.has(key)) continue;
    const value = raw[key];
    if (key === 'vars') {
      const vars = {};
      if (isObject(value)) {
        for (const name of Object.keys(value)) {
          if (isThemeValue(name, value[name])) defineData(vars, name, value[name]);
        }
      }
      defineData(out, key, vars);
    } else if (key === 'particles') {
      if (isObject(value) && PARTICLE_FIELDS.every((f) => Object.hasOwn(value, f) && isParticleValue(f, value[f]))) {
        defineData(out, key, value);
      }
    } else if (key === 'shadow') {
      if (isThemeShadow(value)) defineData(out, key, value);
    } else if (key === 'name') {
      hasName = true;
      // a name with no visible character shows a blank tile in classic, which never stores one (fix loop 1, FX5-5)
      defineData(out, key, typeof value === 'string' && value.length <= NAME_MAX && value.trim() !== '' ? value : FALLBACK_NAME);
    } else if (key === 'description') {
      // classic makes it a tile's title, and an object that no string can be made of throws there at every load (B39, v2.0.0)
      if (typeof value === 'string') defineData(out, key, value);
    } else if (key === 'isPreset') {
      hasPreset = true;
      defineData(out, key, false);
    } else {
      defineData(out, key, value);
    }
  }
  if (!hasName) defineData(out, 'name', FALLBACK_NAME);
  if (!hasPreset) defineData(out, 'isPreset', false);
  if (!Object.hasOwn(out, 'vars')) defineData(out, 'vars', {});
  return out;
}
