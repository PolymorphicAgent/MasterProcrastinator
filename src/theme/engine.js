// src/theme/engine.js (v1.3.3, items 8 to 10; roadmap sections 4.7 and 5): the theme engine. The pure part (colors, the custom themes of
// the stored list, the resolution of the active id, 🌗's target and the settings patch of a pick, applying a theme to the page) is exported and
// tested alone; `createThemeEngine(doc)` is the page's one engine: it reads the three theme keys through the adapter it is attached to, applies
// the effective theme, follows another tab's change, and stores a user's pick through the store.
//
// It never writes at load or on an event (section 4.7): only `pick` and `toggle`, which are a user's pick, write, and only through the store's
// pipeline (`tx.setActiveTheme` for `hw.mp_active_theme_v1`, `tx.patchKey` for `mp.settings`' `lastLightTheme` and `lastDarkTheme`). A theme's
// values reach the page only after `themeView` has validated them, and only through CSSOM (`style.setProperty`), never a style string.
// No storage API is named here (the adapter is passed in); no color literal (presets.js holds them); a caller's mistake is a TypeError that
// names the function and the argument, never a value.
//
// The preview (v1.6.0): `preview(values)` paints the theme editor's draft over the current theme, stored nowhere, and `preview(null)` ends it.
// The draft is validated as a stored custom theme is. One place paints (`paint`): the preview while there is one, else the current theme.
// `current()`, `themes()`, a pick's settings patch and 🌗's target never see it; `pick` and `toggle` end it before they apply. A preview that is
// set, changed or ended repaints with the same frozen `current()` object; only a refresh or a pick makes a new one.

import { KEYS, patchSettings, readVerdict, settingsView } from '../core/schema.js';
import { THEME_VARS, isThemeColor, themeView } from '../core/themeschema.js';
import { applyThemeMode } from './forcedark.js';
import { DEFAULT_DARK, DEFAULT_LIGHT, PRESETS, TEXT, presetById } from './presets.js';

/** The properties the engine sets inline on `<html>` and removes before each apply (the eleven theme variables and four derived tokens). */
export const ENGINE_PROPS = Object.freeze([...THEME_VARS, '--on-primary', '--on-primary-500', '--danger', '--card-shadow']);

export const THEME_NOT_SAVED = "Couldn't save this theme, so it applies to this page only.";
export const UNTITLED_THEME = 'Untitled theme';

const MIDNIGHT = presetById(DEFAULT_DARK);
const SOFT_LIGHT = presetById(DEFAULT_LIGHT);
const SWATCH_VARS = Object.freeze(['--bg', '--surface', '--primary', '--accent']);
/** The id of the theme a preview paints; it is never listed, stored or picked. */
const PREVIEW_ID = 'preview';
const THEME_KEYS = Object.freeze([KEYS.activeTheme, KEYS.themes, KEYS.settings]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);

// ---------- Colors ----------

const clampByte = (n) => Math.min(255, Math.max(0, Math.round(n)));

function hslToRgb(hue, sat, light) {
  const h = (((hue % 360) + 360) % 360) / 360;
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const channel = (t0) => {
    let t = t0;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [clampByte(channel(h + 1 / 3) * 255), clampByte(channel(h) * 255), clampByte(channel(h - 1 / 3) * 255)];
}

/**
 * `[r, g, b]` (0 to 255) for every form `isThemeColor` accepts (hex of 3, 4, 6 or 8 digits; comma `rgb()` and `rgba()` with numbers or
 * percentages; `hsl()` and `hsla()`), alpha ignored; `null` for anything else.
 */
export function rgbOf(value) {
  if (!isThemeColor(value)) return null;
  if (value.startsWith('#')) {
    let digits = value.slice(1);
    if (digits.length <= 4) digits = [...digits].map((d) => d + d).join('');
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16));
  }
  const parts = value.slice(value.indexOf('(') + 1, -1).split(',').map((s) => s.trim());
  if (value.slice(0, 3).toLowerCase() === 'hsl') {
    return hslToRgb(parseFloat(parts[0]), parseFloat(parts[1]) / 100, parseFloat(parts[2]) / 100);
  }
  return parts.slice(0, 3).map((part) => (part.endsWith('%') ? clampByte((parseFloat(part) * 255) / 100) : clampByte(parseFloat(part))));
}

/** Luma over one half (classic's and F3's formula); `false` for a value that is not a theme color. */
export function isLightColor(value) {
  const c = rgbOf(value);
  return c !== null && (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 > 0.5;
}

function luminanceOf(fn, value) {
  const c = rgbOf(value);
  if (c === null) throw typeError(fn, 'both colors must be theme colors');
  const [r, g, b] = c.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two theme colors (F3's `contrast`). */
export function contrastRatio(a, b) {
  const x = luminanceOf('contrastRatio', a);
  const y = luminanceOf('contrastRatio', b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The text color for a button on `value`: white when white reaches 4.5:1 on it, else black (F3's `onCol`). */
export function textOn(value) {
  return contrastRatio(TEXT.white, value) >= 4.5 ? TEXT.white : TEXT.black;
}

// ---------- Themes ----------

/**
 * The custom themes of the stored list, in stored order, each frozen. `raw` is the parsed value of `hw.mp_custom_themes_v1`; anything but an
 * array gives `[]`. An entry that is not an object, has no valid id, has a preset's id or an earlier entry's id is skipped (the presets win,
 * then the first entry). Only the values `themeView` accepts are taken, so an unknown or invalid name never reaches the page.
 */
export function customThemesOf(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    if (!isObject(entry)) continue;
    const view = themeView(entry);
    const id = view.id;
    if (id === null || presetById(id) !== undefined || seen.has(id)) continue;
    seen.add(id);
    const vars = Object.freeze({ ...view.vars });
    const theme = {
      id,
      name: view.name.trim() === '' ? UNTITLED_THEME : view.name,
      mode: Object.hasOwn(vars, '--bg') && isLightColor(vars['--bg']) ? 'light' : 'dark',
      vars,
    };
    if (Object.hasOwn(vars, '--primary')) theme.onPrimary = textOn(vars['--primary']);
    if (Object.hasOwn(vars, '--primary-500')) theme.onPrimary500 = textOn(vars['--primary-500']);
    theme.tokens = Object.freeze({});
    theme.shadow = view.shadow;
    theme.particles = Object.freeze({ ...MIDNIGHT.particles, ...view.particles });
    theme.custom = true;
    out.push(Object.freeze(theme));
  }
  return out;
}

/**
 * The effective theme for the raw value of `hw.mp_active_theme_v1`: `null`, `undefined` or `''` is Midnight (`'default'`), a preset id or a
 * listed custom id is that theme (`'stored'`), anything else is Midnight with source `'fallback'`. The key is never touched (section 4.7).
 */
export function resolveTheme({ active, customs }) {
  if (active === null || active === undefined || active === '') return Object.freeze({ theme: MIDNIGHT, source: 'default' });
  if (typeof active === 'string') {
    const preset = presetById(active);
    if (preset !== undefined) return Object.freeze({ theme: preset, source: 'stored' });
    const custom = customs.find((t) => t.id === active);
    if (custom !== undefined) return Object.freeze({ theme: custom, source: 'stored' });
  }
  return Object.freeze({ theme: MIDNIGHT, source: 'fallback' });
}

const modeCheck = (fn, mode) => {
  if (mode !== 'dark' && mode !== 'light') throw typeError(fn, "mode must be 'dark' or 'light'");
};

/** `'lastLightTheme'` or `'lastDarkTheme'`: the `mp.settings` field that remembers a mode's last theme. */
export function lastKeyOf(mode) {
  modeCheck('lastKeyOf', mode);
  return mode === 'light' ? 'lastLightTheme' : 'lastDarkTheme';
}

/**
 * What 🌗 goes to from `current` (`{ theme, source }`): the other mode's remembered id when it is a preset or a listed custom theme whose mode
 * is that other mode, else Soft Light (to light) or Midnight (to dark). `settings` is the raw `mp.settings` object (anything else gives the defaults).
 */
export function toggleTarget({ current, settings, customs }) {
  const other = current.theme.mode === 'dark' ? 'light' : 'dark';
  const view = settingsView(isObject(settings) ? settings : {});
  const id = view[lastKeyOf(other)];
  if (typeof id === 'string') {
    const found = presetById(id) ?? customs.find((t) => t.id === id);
    if (found !== undefined && found.mode === other) return found;
  }
  return other === 'light' ? SOFT_LIGHT : MIDNIGHT;
}

/**
 * The `mp.settings` patch of a pick: the target in its mode's slot and, when the pick changes the mode and the theme it leaves was not the
 * fallback for an unknown id, that theme in the other slot (so the first 🌗 after a choice made elsewhere comes back to it). Key order: target first.
 */
export function recordPatch({ current, target }) {
  const patch = { [lastKeyOf(target.mode)]: target.id };
  if (current.theme.mode !== target.mode && current.source !== 'fallback') patch[lastKeyOf(current.theme.mode)] = current.theme.id;
  return patch;
}

function docCheck(fn, doc) {
  if (doc === null || typeof doc !== 'object' || doc.documentElement === null || typeof doc.documentElement !== 'object'
    || doc.documentElement.style === null || typeof doc.documentElement.style !== 'object') {
    throw typeError(fn, 'doc must be a document');
  }
}

/**
 * Put `theme` on the page: every managed property is removed first, then the theme's values are set inline on `<html>` (its vars, its two
 * button text colors, its tokens and its shadow when it has them), then the mode. Every theme is applied with all of its values.
 */
export function applyTheme(doc, theme) {
  docCheck('applyTheme', doc);
  if (!isObject(theme) || !isObject(theme.vars)) throw typeError('applyTheme', 'theme must be a theme');
  const style = doc.documentElement.style;
  for (const name of ENGINE_PROPS) style.removeProperty(name);
  for (const name of Object.keys(theme.vars)) style.setProperty(name, theme.vars[name]);
  if (theme.onPrimary !== undefined) style.setProperty('--on-primary', theme.onPrimary);
  if (theme.onPrimary500 !== undefined) style.setProperty('--on-primary-500', theme.onPrimary500);
  for (const name of Object.keys(theme.tokens ?? {})) style.setProperty(name, theme.tokens[name]);
  if (typeof theme.shadow === 'string') style.setProperty('--card-shadow', theme.shadow);
  applyThemeMode(doc, theme.mode);
}

/** The four colors of a tile: `--bg`, `--surface`, `--primary`, `--accent`; a missing one is taken from the mode's preset. */
export function swatchesOf(theme) {
  const base = theme.mode === 'light' ? SOFT_LIGHT : MIDNIGHT;
  return SWATCH_VARS.map((name) => (Object.hasOwn(theme.vars, name) ? theme.vars[name] : base.vars[name]));
}

// ---------- The preview ----------

/** The theme a preview paints: the draft's values, validated and completed as a stored custom theme's are (`customThemesOf`). */
function previewThemeOf(values) {
  if (!isObject(values) || !isObject(values.vars) || !isObject(values.particles) || (values.shadow !== null && typeof values.shadow !== 'string')) {
    throw typeError('preview', 'values must be null or { vars, particles, shadow }');
  }
  const { vars, particles, shadow } = values;
  return customThemesOf([{ id: PREVIEW_ID, vars, particles, shadow }])[0];
}

// ---------- The engine ----------

const throwLater = (err) => setTimeout(() => { throw err; });

function readRaw(local, key) {
  try {
    const raw = local.get(key);
    return typeof raw === 'string' ? raw : null;
  } catch {
    return null; // a throwing read counts as absent
  }
}

const customsFrom = (raw) => {
  const verdict = readVerdict(KEYS.themes, raw);
  return verdict.state === 'ok' ? customThemesOf(verdict.value) : [];
};
const settingsRawFrom = (raw) => {
  const verdict = readVerdict(KEYS.settings, raw);
  return verdict.state === 'ok' || verdict.state === 'empty' || verdict.state === 'absent' ? verdict.value : null;
};

/** The result of a store call that did not run the pick: a refusal's reason or a failure's cause. */
const failedResult = (res) => Object.freeze({ status: 'failed', cause: res.status === 'refused' ? res.reason : res.cause });

export function createThemeEngine(doc) {
  docCheck('createThemeEngine', doc);
  let local = null;
  let store = null;
  let customs = Object.freeze([]);
  let cur = Object.freeze({ theme: MIDNIGHT, source: 'default' });
  let previewed = null;
  let inflight = 0;
  const listeners = new Set();

  /** The one place that paints: the preview while there is one, else the current theme; then the listeners, with both. */
  function paint() {
    const shown = previewed ?? cur.theme;
    applyTheme(doc, shown);
    for (const fn of [...listeners]) {
      try {
        fn(cur, shown);
      } catch (err) {
        throwLater(err);
      }
    }
  }

  function setCurrent(next) {
    cur = Object.freeze({ theme: next.theme, source: next.source });
    paint();
  }

  /** Paint `values` (`{ vars, particles, shadow }`) over the current theme, or end the preview (`null`). Reads and writes no storage. */
  function preview(values) {
    const next = values === null ? null : previewThemeOf(values);
    if (next === null && previewed === null) return;
    previewed = next;
    paint();
  }

  /**
   * Read the active key and the themes key and apply what they say. Writes nothing. `mp.settings` is read only where it is used, at a 🌗 click
   * (`toggle`), never from a copy cached here, so a toggle never works from a stale list.
   */
  function refresh() {
    if (local === null) return;
    const active = readRaw(local, KEYS.activeTheme);
    customs = Object.freeze(customsFrom(readRaw(local, KEYS.themes)));
    setCurrent(resolveTheme({ active, customs }));
  }

  function attach(adapter) {
    if (local !== null) throw typeError('attach', 'the engine is already attached');
    if (adapter === null || typeof adapter !== 'object' || typeof adapter.get !== 'function' || typeof adapter.onChange !== 'function') {
      throw typeError('attach', 'local must be an adapter with get and onChange');
    }
    local = adapter;
    refresh();
    local.onChange((e) => {
      if (e.key === null || e.key === undefined || THEME_KEYS.includes(e.key)) refresh();
    });
  }

  function connect(s) {
    if (s === null || typeof s !== 'object' || typeof s.run !== 'function') throw typeError('connect', 'store must have a run function');
    store = s;
  }

  /** In the lock: the custom target still exists, then the active key, then the settings patch (whose refusal or failure is ignored). */
  async function writePick(tx, target, patch) {
    if (target.custom === true) {
      const raw = tx.env.local.get(KEYS.themes);
      const listed = customsFrom(typeof raw === 'string' ? raw : null);
      if (!listed.some((t) => t.id === target.id)) return { status: 'gone' };
    }
    const active = tx.setActiveTheme(target.id);
    if (active.status === 'failed') return { status: 'failed', cause: active.cause };
    const settings = await tx.patchKey(KEYS.settings, (raw) => patchSettings(raw, patch));
    return { status: 'themed', wrote: active.status === 'written' || settings.status === 'written' };
  }

  async function save(target, patch) {
    inflight += 1;
    let result;
    try {
      const res = await store.run('theme', (tx) => writePick(tx, target, patch), { kind: 'save' });
      if (res.status === 'themed') result = Object.freeze({ status: res.wrote ? 'saved' : 'unchanged' });
      else if (res.status === 'gone') result = Object.freeze({ status: 'failed', cause: 'gone' });
      else if (res.status === 'refused' || res.status === 'failed') result = failedResult(res);
      else result = Object.freeze({ status: 'failed', cause: 'unexpected' });
    } catch {
      result = Object.freeze({ status: 'failed', cause: 'unexpected' }); // never a rejection
    } finally {
      inflight -= 1;
    }
    // The engine's own writes fire no storage event in this page: show what storage holds now (the pick, or a later write by another tab).
    if ((result.status === 'saved' || result.status === 'unchanged') && inflight === 0) refresh();
    return result;
  }

  function applyPick(target) {
    const patch = recordPatch({ current: cur, target });
    previewed = null;
    setCurrent({ theme: target, source: 'page' });
    if (store === null) return Promise.resolve(Object.freeze({ status: 'page-only' }));
    return save(target, patch);
  }

  function pick(id) {
    const target = typeof id === 'string' ? (presetById(id) ?? customs.find((t) => t.id === id)) : undefined;
    if (target === undefined) throw typeError('pick', 'id must be a preset id or the id of a listed custom theme');
    return applyPick(target);
  }

  /** 🌗: reads `mp.settings` and the themes key again now (a read, nothing is written), then picks the other mode's theme. */
  function toggle() {
    let listed = customs;
    let settings = null;
    if (local !== null) {
      listed = customsFrom(readRaw(local, KEYS.themes));
      settings = settingsRawFrom(readRaw(local, KEYS.settings));
    }
    return applyPick(toggleTarget({ current: cur, settings, customs: listed }));
  }

  /**
   * `fn(cur, shown)` after every paint: `cur` is `current()`, `shown` the theme on the page (the preview's while there is one). A listener
   * never calls `preview`, `pick` or `refresh`: the listeners after it would end with the older colors.
   */
  function onApply(fn) {
    if (typeof fn !== 'function') throw typeError('onApply', 'fn must be a function');
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }

  return Object.freeze({
    attach,
    connect,
    current: () => cur,
    themes: () => Object.freeze({ presets: PRESETS, customs }),
    pick,
    toggle,
    preview,
    previewing: () => previewed !== null,
    onApply,
    refresh,
  });
}
