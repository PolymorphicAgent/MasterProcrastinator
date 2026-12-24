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
//
// Force Dark (v1.6.1): the engine looks (`isForcedDark`) at a refresh, a pick and 🌗, and after `attach` when the window gets the focus, the page
// becomes visible or `prefers-color-scheme` changes. A look never paints and never writes; it tells usercolor.js. While the browser forces its dark
// colors a light theme would be repainted, so the page wears a dark one in its place (the fallback: the current theme when it is dark, else the last
// dark theme) with the values `applyTheme` corrects. The fallback is painted, never stored: `current()` stays the user's choice.

import { KEYS, patchSettings, readVerdict, settingsView } from '../core/schema.js';
import { THEME_VARS, themeView } from '../core/themeschema.js';
import { contrastRatio, isLightColor, rgbOf, textOn } from './color.js';
import { applyThemeMode, fdBg, fdFg, fdText, isForcedDark } from './forcedark.js';
import { DEFAULT_DARK, DEFAULT_LIGHT, PRESETS, TEXT, presetById } from './presets.js';
import { setUserColorsForced } from './usercolor.js';

// The color functions live in color.js (v1.6.1); the engine still gives them to its importers.
export { contrastRatio, isLightColor, rgbOf, textOn } from './color.js';

/**
 * The properties the engine sets inline on `<html>` and removes before each apply (the eleven theme variables and six derived tokens; `--knob-on`
 * and `--day-ring` only while forcing).
 */
export const ENGINE_PROPS = Object.freeze([...THEME_VARS, '--on-primary', '--on-primary-500', '--danger', '--card-shadow', '--knob-on', '--day-ring']);

export const THEME_NOT_SAVED = "Couldn't save this theme, so it applies to this page only.";
export const THEME_FORCED = "Your browser is forcing dark colors on this page, so light themes can't show. 🌗 works again when it stops.";
export const UNTITLED_THEME = 'Untitled theme';

const MIDNIGHT = presetById(DEFAULT_DARK);
const SOFT_LIGHT = presetById(DEFAULT_LIGHT);
const SWATCH_VARS = Object.freeze(['--bg', '--surface', '--primary', '--accent']);
/** The id of the theme a preview paints; it is never listed, stored or picked. */
const PREVIEW_ID = 'preview';
const THEME_KEYS = Object.freeze([KEYS.activeTheme, KEYS.themes, KEYS.settings]);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);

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

/** The 60:40 sRGB mix of two theme colors, as `#rrggbb`. */
function mix6040(a, b) {
  const other = rgbOf(b);
  return `#${rgbOf(a).map((v, i) => Math.round(v * 0.6 + other[i] * 0.4).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The values that replace a theme's own while the browser forces its dark colors, as `[property, value]` pairs: text colors it would darken are
 * lightened, fills it would darken are scaled (the border too: the month grid draws its lines with it as a background), the texts on the two buttons
 * follow their new colors, and the checked switch's knob and the opened day's ring get colors of their own. A variable the theme lacks counts as
 * Midnight's.
 */
function forcedValuesOf(theme) {
  const of = (name) => (Object.hasOwn(theme.vars, name) ? theme.vars[name] : MIDNIGHT.vars[name]);
  const primary = fdBg(of('--primary'));
  const primary500 = fdBg(of('--primary-500'));
  const knob = fdBg(TEXT.white);
  return [
    ['--text', fdText(of('--text'))],
    ['--link', fdText(of('--link'))],
    ['--muted', fdBg(fdText(of('--muted')))],
    ['--accent', fdBg(fdText(of('--accent')))],
    ['--primary', primary],
    ['--primary-500', primary500],
    ['--border', fdBg(of('--border'))],
    ['--on-primary', fdFg(primary)],
    ['--on-primary-500', fdFg(primary500)],
    ['--knob-on', contrastRatio(knob, primary500) >= 3 ? knob : TEXT.black],
    ['--day-ring', fdBg(mix6040(of('--primary-500'), of('--text')))],
  ];
}

/**
 * Put `theme` on the page: every managed property is removed first, then the theme's values are set inline on `<html>` (its vars, its two
 * button text colors, its tokens and its shadow when it has them), then, while the browser forces its dark colors (`forced`), the corrected
 * values over them, then the mode. Every theme is applied with all of its values.
 */
export function applyTheme(doc, theme, forced = false) {
  docCheck('applyTheme', doc);
  if (!isObject(theme) || !isObject(theme.vars)) throw typeError('applyTheme', 'theme must be a theme');
  const style = doc.documentElement.style;
  for (const name of ENGINE_PROPS) style.removeProperty(name);
  for (const name of Object.keys(theme.vars)) style.setProperty(name, theme.vars[name]);
  if (theme.onPrimary !== undefined) style.setProperty('--on-primary', theme.onPrimary);
  if (theme.onPrimary500 !== undefined) style.setProperty('--on-primary-500', theme.onPrimary500);
  for (const name of Object.keys(theme.tokens ?? {})) style.setProperty(name, theme.tokens[name]);
  if (typeof theme.shadow === 'string') style.setProperty('--card-shadow', theme.shadow);
  if (forced) for (const [name, value] of forcedValuesOf(theme)) style.setProperty(name, value);
  applyThemeMode(doc, theme.mode);
}

/**
 * The four colors of a tile: `--bg`, `--surface`, `--primary`, `--accent`; a missing one is taken from the mode's preset. While forcing they are
 * corrected as backgrounds (`fdBg`), so that a light theme's tile stays light.
 */
export function swatchesOf(theme, forced = false) {
  const base = theme.mode === 'light' ? SOFT_LIGHT : MIDNIGHT;
  const colors = SWATCH_VARS.map((name) => (Object.hasOwn(theme.vars, name) ? theme.vars[name] : base.vars[name]));
  return forced ? colors.map(fdBg) : colors;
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
  let forced = false;
  /** `mp.settings` as last read, or the `lastDarkTheme` of a pick: the fallback's dark theme comes from it. */
  let remembered = null;
  let shown = cur.theme;
  /** Does the page wear a dark theme in place of a light one? */
  let fellBack = false;
  const listeners = new Set();

  /** The theme for the page: the preview or the current theme; while forcing a light one gives way to the current dark theme, else the last one. */
  function shownOf() {
    const wanted = previewed ?? cur.theme;
    if (!forced || wanted.mode !== 'light') return wanted;
    return cur.theme.mode === 'dark' ? cur.theme : toggleTarget({ current: cur, settings: remembered, customs });
  }

  function readRemembered() {
    // While a pick is being saved, its `lastDarkTheme` may not be in storage yet: what the pick set stays.
    if (local === null || inflight > 0) return;
    remembered = settingsRawFrom(readRaw(local, KEYS.settings));
  }

  /** Ask whether the browser forces its dark colors now. Never paints the theme; true when the answer changed. */
  function look() {
    const next = isForcedDark(doc);
    if (next === forced) return false;
    forced = next;
    if (forced) readRemembered();
    setUserColorsForced(forced);
    return true;
  }

  /** The one place that paints: the theme for the page, then the listeners, with the current theme and it. */
  function paint() {
    shown = shownOf();
    fellBack = shown !== (previewed ?? cur.theme);
    applyTheme(doc, shown, forced);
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
   * Read the active key and the themes key and apply what they say. Writes nothing. `mp.settings` is read for the fallback's dark theme only: a
   * 🌗 click (`toggle`) reads it again, never from a copy cached here, so a toggle never works from a stale list.
   */
  function refresh() {
    if (local === null) return;
    const active = readRaw(local, KEYS.activeTheme);
    customs = Object.freeze(customsFrom(readRaw(local, KEYS.themes)));
    readRemembered();
    look();
    setCurrent(resolveTheme({ active, customs }));
  }

  /** Forced dark starts and stops with no event of its own: look again at the moments it may have. A changed answer paints, with the same `cur`. */
  function watch() {
    const view = doc.defaultView;
    if (!view) return;
    const lookAndPaint = () => {
      if (look()) paint();
    };
    view.addEventListener('focus', lookAndPaint);
    doc.addEventListener('visibilitychange', () => {
      if (doc.visibilityState === 'visible') lookAndPaint();
    });
    view.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', lookAndPaint);
  }

  function attach(adapter) {
    if (local !== null) throw typeError('attach', 'the engine is already attached');
    if (adapter === null || typeof adapter !== 'object' || typeof adapter.get !== 'function' || typeof adapter.onChange !== 'function') {
      throw typeError('attach', 'local must be an adapter with get and onChange');
    }
    local = adapter;
    refresh();
    watch();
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
    look();
    if (patch.lastDarkTheme !== undefined) remembered = { lastDarkTheme: patch.lastDarkTheme };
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

  /**
   * 🌗: looks first. While forcing it changes nothing (`forced`): no press could change what is seen, and each would change the stored theme. If
   * forcing has stopped unnoticed and the page wore a fallback for a light current theme, showing that theme is all it does (`unchanged`). Else it
   * reads `mp.settings` and the themes key again now (a read, nothing is written) and picks the other mode's theme.
   */
  function toggle() {
    const wore = fellBack && cur.theme.mode === 'light';
    const changed = look();
    if (forced) {
      if (changed) paint();
      return Promise.resolve(Object.freeze({ status: 'forced' }));
    }
    if (changed && wore) {
      paint();
      return Promise.resolve(Object.freeze({ status: 'unchanged' }));
    }
    let listed = customs;
    let settings = null;
    if (local !== null) {
      listed = customsFrom(readRaw(local, KEYS.themes));
      settings = settingsRawFrom(readRaw(local, KEYS.settings));
    }
    return applyPick(toggleTarget({ current: cur, settings, customs: listed }));
  }

  /**
   * `fn(cur, shown)` after every paint: `cur` is `current()`, `shown` the theme on the page (the preview's while there is one, the fallback while
   * forcing hides a light one). A listener never calls `preview`, `pick` or `refresh`: the listeners after it would end with the older colors.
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
    /** The theme on the page. */
    shown: () => shown,
    /** Does the browser force its dark colors on the page, as last looked? */
    forced: () => forced,
    themes: () => Object.freeze({ presets: PRESETS, customs }),
    pick,
    toggle,
    preview,
    previewing: () => previewed !== null,
    onApply,
    refresh,
  });
}
