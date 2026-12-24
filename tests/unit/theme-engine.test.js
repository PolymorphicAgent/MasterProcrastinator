// tests/unit/theme-engine.test.js (v1.3.3, items 8 to 10; v1.6.0, item 2, the preview; v1.6.1, item 4, Force Dark): src/theme/engine.js. A fake document with a style map and a meta, a fake `local` that
// counts every write, and a fake store whose `run` calls `fn` with a fake `tx` that writes the fake `local` the way the real one does (a
// `written` or `noop`, a `malformed` refusal over an unreadable group key). The page's own engine is driven; nothing here reads the real storage.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { KEYS, readVerdict } from '../../src/core/schema.js';
import {
  ENGINE_PROPS, THEME_FORCED, THEME_NOT_SAVED, applyTheme, contrastRatio, createThemeEngine, customThemesOf, isLightColor, lastKeyOf, recordPatch,
  resolveTheme, rgbOf, swatchesOf, textOn, toggleTarget,
} from '../../src/theme/engine.js';
import { fdBg, fdFg, fdText } from '../../src/theme/forcedark.js';
import { PRESETS, TEXT, presetById } from '../../src/theme/presets.js';
import { applyUserColor } from '../../src/theme/usercolor.js';

const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const v2themes = fixture('v2-themes.json').local['hw.mp_custom_themes_v1'];
const [TH1, TH2, TH3] = v2themes.map((t) => t.id);

const MIDNIGHT = presetById('midnight');
const SOFT = presetById('soft-light');
const ARCTIC = presetById('arctic-frost');

// ---------- fakes ----------

function fakeDoc() {
  const style = new Map();
  const log = [];
  const meta = { content: '' };
  const doc = {
    documentElement: {
      dataset: {},
      style: {
        setProperty: (name, value) => { style.set(name, value); log.push(['set', name]); },
        removeProperty: (name) => { style.delete(name); log.push(['remove', name]); },
      },
    },
    querySelector: (sel) => (sel === 'meta[name="color-scheme"]' ? meta : null),
  };
  return { doc, style, log, meta };
}

/**
 * Give a fake document a window, so that the engine's probe can answer: `state.forced` is what the browser does now. `fire` runs what the engine
 * listens to (`focus`, `visibilitychange`, the change of `prefers-color-scheme`); `modes` is every value `data-theme` was given.
 */
function addWindow(page, forced) {
  const state = { forced, highContrast: false };
  const listeners = { focus: [], visibilitychange: [], scheme: [] };
  const listen = (expected, list) => (type, fn) => {
    assert.equal(type, expected);
    list.push(fn);
  };
  page.doc.defaultView = {
    matchMedia: (query) => {
      if (query === '(forced-colors: active)') return { matches: state.highContrast };
      assert.equal(query, '(prefers-color-scheme: dark)');
      return { matches: false, addEventListener: listen('change', listeners.scheme) };
    },
    getComputedStyle: () => (state.forced
      ? { backgroundColor: 'rgb(18, 18, 18)', color: 'rgb(0, 0, 0)' }
      : { backgroundColor: 'rgb(255, 255, 255)', color: 'rgb(255, 255, 255)' }),
    addEventListener: listen('focus', listeners.focus),
  };
  page.doc.createElement = () => ({ style: { setProperty: () => {} }, remove: () => {} });
  page.doc.documentElement.append = () => {};
  page.doc.addEventListener = listen('visibilitychange', listeners.visibilitychange);
  page.doc.visibilityState = 'visible';
  const modes = [];
  let mode;
  Object.defineProperty(page.doc.documentElement.dataset, 'theme', { get: () => mode, set: (v) => { mode = v; modes.push(v); }, enumerable: true });
  return { state, listeners, modes, fire: (name) => { for (const fn of listeners[name]) fn(); } };
}

function fakeLocal(initial = {}) {
  const data = new Map(Object.entries(initial));
  const writes = [];
  const reads = [];
  let listener = null;
  let unsubscribed = 0;
  const local = {
    kind: 'local',
    get: (key) => { reads.push(key); if (local.throwOn === key) throw new Error('read failed'); return data.has(key) ? data.get(key) : null; },
    set: (key, value) => { writes.push(['set', key]); data.set(key, value); },
    remove: (key) => { writes.push(['remove', key]); data.delete(key); },
    onChange: (fn) => { listener = fn; return () => { unsubscribed += 1; listener = null; }; },
    throwOn: null,
  };
  return { local, data, writes, reads, emit: (e) => listener?.(e), hasListener: () => listener !== null, unsubscribed: () => unsubscribed };
}

/** A store whose `run` calls `fn(tx)`. `tx` writes the fake local like the real tx: setActiveTheme (written or noop), patchKey (noop or written, malformed over an unreadable key). */
function fakeStore(world, options = {}) {
  const afterActive = () => options.afterActive?.();
  const calls = [];
  const { local } = world;
  const tx = {
    env: { local },
    setActiveTheme(id) {
      if (options.activeResult !== undefined) return options.activeResult;
      if (local.get(KEYS.activeTheme) === id) return { status: 'noop', ctx: {} };
      local.set(KEYS.activeTheme, id);
      afterActive();
      return { status: 'written', ctx: {} };
    },
    async patchKey(key, apply) {
      if (options.settingsResult !== undefined) return options.settingsResult;
      const raw = local.get(key);
      const verdict = readVerdict(key, raw);
      if (verdict.state === 'unreadable') return { status: 'refused', reason: 'malformed', key, ctx: {} };
      const out = apply(verdict.value, {});
      const next = JSON.stringify(out);
      if (next === raw) return { status: 'noop', ctx: {} };
      local.set(key, next);
      return { status: 'written', ctx: {} };
    },
  };
  return {
    calls,
    async run(name, fn, opts) {
      calls.push({ name, opts });
      if (options.gate !== undefined) await options.gate(calls.length);
      if (options.outer !== undefined) return options.outer;
      const out = await fn(tx);
      if (options.afterFn !== undefined) options.afterFn(world);
      return out;
    },
  };
}

function rig({ stored = {}, store = undefined, connect = true, attach = true, forced = undefined } = {}) {
  const page = fakeDoc();
  const win = forced === undefined ? null : addWindow(page, forced);
  const world = fakeLocal(stored);
  const engine = createThemeEngine(page.doc);
  const st = connect ? fakeStore(world, store) : null;
  if (attach) engine.attach(world.local);
  if (st !== null) engine.connect(st);
  return { page, world, engine, store: st, win };
}

const json = (v) => JSON.stringify(v);
const settingsOf = (world) => JSON.parse(world.data.get(KEYS.settings));

// ---------- pure part ----------

describe('rgbOf, isLightColor, contrastRatio and textOn', () => {
  test('every form isThemeColor accepts gives its rgb; alpha is ignored', () => {
    assert.deepEqual(rgbOf('#abc'), [170, 187, 204]);
    assert.deepEqual(rgbOf('#abcd'), [170, 187, 204]);
    assert.deepEqual(rgbOf('#0b1220'), [11, 18, 32]);
    assert.deepEqual(rgbOf('#0B1220cc'), [11, 18, 32]);
    assert.deepEqual(rgbOf('rgb(1, 2, 3)'), [1, 2, 3]);
    assert.deepEqual(rgbOf('rgba(1,2,3,0.5)'), [1, 2, 3]);
    assert.deepEqual(rgbOf('RGB(255, 0, 10)'), [255, 0, 10]);
    assert.deepEqual(rgbOf('rgb(100%, 0%, 50%)'), [255, 0, 128]);
    assert.deepEqual(rgbOf('hsl(0, 100%, 50%)'), [255, 0, 0]);
    assert.deepEqual(rgbOf('hsl(120, 100%, 25%)'), [0, 128, 0]);
    assert.deepEqual(rgbOf('hsla(240, 100%, 50%, 0.5)'), [0, 0, 255]);
    assert.deepEqual(rgbOf('hsl(120deg, 50%, 50%)'), [64, 191, 64]);
    assert.deepEqual(rgbOf('hsl(360, 0%, 100%)'), [255, 255, 255]);
  });

  test('anything isThemeColor refuses is null', () => {
    for (const bad of ['red', 'rgb(1 2 3)', 'var(--x)', '#12', '#12345', '', 'rgb(300, 0, 0)', 'url(#a)', 5, null, undefined, {}]) {
      assert.equal(rgbOf(bad), null, String(bad));
    }
  });

  test("isLightColor is classic's luma over one half, false for a non-color", () => {
    assert.equal(isLightColor('#f6f7fb'), true);
    assert.equal(isLightColor('#0b1220'), false);
    assert.equal(isLightColor('hsl(0, 0%, 80%)'), true);
    assert.equal(isLightColor('red'), false);
    assert.equal(isLightColor('#808080'), true); // luma 128/255 = 0.502
    assert.equal(isLightColor('#7f7f7f'), false);
  });

  test("contrastRatio is WCAG's (21:1, and F3's 4.5 boundary) and refuses a non-color", () => {
    assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21);
    assert.equal(contrastRatio('#767676', '#ffffff').toFixed(2), '4.54');
    assert.throws(() => contrastRatio('red', '#ffffff'), TypeError);
  });

  test("textOn is F3's onCol: white when white reaches 4.5:1, else black; it gives each preset its table", () => {
    assert.equal(textOn('#6d28d9'), TEXT.white);
    assert.equal(textOn('#fbbf24'), TEXT.black);
    assert.equal(textOn('#767676'), TEXT.white); // 4.54:1
    assert.equal(textOn('#777777'), TEXT.black); // 4.48:1
    for (const p of PRESETS) {
      assert.equal(textOn(p.vars['--primary']), p.onPrimary, p.id);
      assert.equal(textOn(p.vars['--primary-500']), p.onPrimary500, p.id);
    }
  });
});

describe('customThemesOf', () => {
  const entry = (id, extra = {}) => ({ id, name: `Theme ${id}`, vars: { '--bg': '#101010', '--primary': '#fbbf24' }, ...extra });

  test('anything but an array gives []', () => {
    for (const raw of [null, undefined, {}, 'x', 5, { 0: entry('a') }]) assert.deepEqual(customThemesOf(raw), []);
  });

  test('non-objects and entries with no valid id are skipped, in stored order', () => {
    const list = customThemesOf([null, 5, 'x', [], entry('a'), { name: 'no id' }, { id: '' }, { id: 7 }, { id: 'x'.repeat(201) }, entry('b')]);
    assert.deepEqual(list.map((t) => t.id), ['a', 'b']);
  });

  test('a preset id is skipped (the preset wins) and a repeated custom id keeps its first entry', () => {
    const list = customThemesOf([entry('midnight'), entry('dup', { name: 'First' }), entry('soft-light'), entry('dup', { name: 'Second' })]);
    assert.deepEqual(list.map((t) => [t.id, t.name]), [['dup', 'First']]);
    // an id is a value: 'constructor' and '__proto__' are valid ids here (parseJSON drops reserved KEYS, not values), and no preset lookup finds them
    assert.deepEqual(customThemesOf([entry('constructor'), entry('__proto__')]).map((t) => t.id), ['constructor', '__proto__']);
  });

  test("the name is the view's, or 'Untitled theme' when empty or blank", () => {
    const names = customThemesOf([entry('a', { name: '' }), entry('b', { name: '   ' }), entry('c', { name: 7 }), entry('d', { name: '<b>x</b>' }), { id: 'e', vars: {} }]).map((t) => t.name);
    assert.deepEqual(names, ['Untitled theme', 'Untitled theme', 'Untitled theme', '<b>x</b>', 'Untitled theme']);
  });

  test('the mode is light only for a valid, light --bg; no --bg or an invalid one is dark', () => {
    const modes = customThemesOf([
      entry('light', { vars: { '--bg': '#f6f7fb' } }), entry('dark', { vars: { '--bg': '#0b1220' } }), entry('none', { vars: {} }),
      entry('bad', { vars: { '--bg': 'white' } }), entry('hsl', { vars: { '--bg': 'hsl(0, 0%, 90%)' } }),
    ]).map((t) => [t.id, t.mode]);
    assert.deepEqual(modes, [['light', 'light'], ['dark', 'dark'], ['none', 'dark'], ['bad', 'dark'], ['hsl', 'light']]);
  });

  test('only valid known vars are taken: no unknown name, no invalid value, no CSS in a value', () => {
    const [t] = customThemesOf([entry('a', { vars: {
      '--bg': '#112233', '--text': 'red', '--surface': 'url(http://x)', '--future-var': '#ffffff', '--card-shadow': '0 0 4px #000000',
      '--link': 'var(--text)', '--accent': 'rgb(1, 2, 3)', constructor: '#fff', '--primary': '#abcdef; x: y',
    } })]);
    assert.deepEqual({ ...t.vars }, { '--bg': '#112233', '--accent': 'rgb(1, 2, 3)' });
  });

  test('onPrimary and onPrimary500 exist only with a valid --primary and --primary-500', () => {
    const [a, b] = customThemesOf([entry('a', { vars: { '--primary': '#fbbf24', '--primary-500': '#6d28d9' } }), entry('b', { vars: { '--bg': '#000000' } })]);
    assert.equal(a.onPrimary, TEXT.black);
    assert.equal(a.onPrimary500, TEXT.white);
    assert.equal(Object.hasOwn(b, 'onPrimary'), false);
    assert.equal(Object.hasOwn(b, 'onPrimary500'), false);
  });

  test("shadow is the view's valid shadow or null; particles are the valid fields over Midnight's", () => {
    const [a, b, c] = customThemesOf([
      entry('a', { shadow: '0 8px 24px rgba(0, 0, 0, 0.35)', particles: { h: 10, s: 2, opacity: 0.5 } }),
      entry('b', { shadow: 'calc(1px) red' }), entry('c', { particles: 'x' }),
    ]);
    assert.equal(a.shadow, '0 8px 24px rgba(0, 0, 0, 0.35)');
    assert.deepEqual({ ...a.particles }, { ...MIDNIGHT.particles, h: 10, opacity: 0.5 });
    assert.equal(b.shadow, null);
    assert.deepEqual({ ...c.particles }, { ...MIDNIGHT.particles });
  });

  test('each theme is frozen, flagged custom, with empty tokens', () => {
    const [t] = customThemesOf([entry('a')]);
    for (const part of [t, t.vars, t.tokens, t.particles]) assert.ok(Object.isFrozen(part));
    assert.equal(t.custom, true);
    assert.deepEqual({ ...t.tokens }, {});
  });

  test("classic's custom themes (v2-themes): th2's shadow and five vars, th3's extra vars left out", () => {
    const list = customThemesOf(v2themes);
    assert.deepEqual(list.map((t) => t.id), [TH1, TH2, TH3]);
    assert.equal(list[1].shadow, '0 8px 24px rgba(0, 0, 0, 0.35)');
    assert.deepEqual(Object.keys(list[1].vars), ['--bg', '--text', '--surface', '--primary', '--accent']);
    assert.ok(!Object.hasOwn(list[2].vars, '--future-var') && !Object.hasOwn(list[2].vars, '--another-future'));
  });
});

describe('resolveTheme', () => {
  const customs = customThemesOf(v2themes);

  test('null, undefined and an empty string are Midnight by default', () => {
    for (const active of [null, undefined, '']) assert.deepEqual({ ...resolveTheme({ active, customs }) }, { theme: MIDNIGHT, source: 'default' });
  });

  test('a preset id and a listed custom id are stored', () => {
    for (const p of PRESETS) assert.deepEqual({ ...resolveTheme({ active: p.id, customs }) }, { theme: p, source: 'stored' });
    const r = resolveTheme({ active: TH2, customs });
    assert.equal(r.theme, customs[1]);
    assert.equal(r.source, 'stored');
  });

  test('anything else is Midnight with source fallback (the key is never touched)', () => {
    for (const active of ['nope', 'x'.repeat(201), 'constructor', '__proto__', 'toString', 'Midnight', 'custom_missing', 5, {}, [], true]) {
      assert.deepEqual({ ...resolveTheme({ active, customs }) }, { theme: MIDNIGHT, source: 'fallback' }, String(active));
    }
    assert.equal(resolveTheme({ active: TH2, customs: [] }).source, 'fallback');
  });
});

describe('lastKeyOf, toggleTarget and recordPatch', () => {
  const customs = customThemesOf([
    { id: 'dark1', name: 'D', vars: { '--bg': '#101010' } }, { id: 'light1', name: 'L', vars: { '--bg': '#f0f0f0' } },
  ]);
  const cur = (theme, source = 'stored') => ({ theme, source });

  test('lastKeyOf names the slot of a mode and refuses another', () => {
    assert.equal(lastKeyOf('light'), 'lastLightTheme');
    assert.equal(lastKeyOf('dark'), 'lastDarkTheme');
    assert.throws(() => lastKeyOf('sepia'), TypeError);
  });

  test("toggleTarget goes to the other mode's remembered preset or custom theme", () => {
    assert.equal(toggleTarget({ current: cur(MIDNIGHT), settings: { lastLightTheme: 'arctic-frost' }, customs }), ARCTIC);
    assert.equal(toggleTarget({ current: cur(MIDNIGHT), settings: { lastLightTheme: 'light1' }, customs }), customs[1]);
    assert.equal(toggleTarget({ current: cur(ARCTIC), settings: { lastDarkTheme: 'dark1' }, customs }), customs[0]);
    assert.equal(toggleTarget({ current: cur(ARCTIC), settings: { lastDarkTheme: 'cyberpunk' }, customs }), presetById('cyberpunk'));
  });

  test('a remembered id of the wrong mode, a deleted one, a bad one or none gives Soft Light (to light) or Midnight (to dark)', () => {
    for (const settings of [{ lastLightTheme: 'cyberpunk' }, { lastLightTheme: 'dark1' }, { lastLightTheme: 'gone' }, { lastLightTheme: null },
      { lastLightTheme: 7 }, { lastLightTheme: '' }, {}, null, undefined, [], 'x']) {
      assert.equal(toggleTarget({ current: cur(MIDNIGHT), settings, customs }), SOFT, json(settings));
    }
    assert.equal(toggleTarget({ current: cur(ARCTIC), settings: { lastDarkTheme: 'soft-light' }, customs }), MIDNIGHT);
    assert.equal(toggleTarget({ current: cur(ARCTIC), settings: {}, customs }), MIDNIGHT);
    // a custom theme edited in classic: remembered as light, now dark
    assert.equal(toggleTarget({ current: cur(MIDNIGHT), settings: { lastLightTheme: 'dark1' }, customs }), SOFT);
  });

  test('recordPatch: the same mode records the target only; a mode change records the theme left too, target first', () => {
    assert.deepEqual(recordPatch({ current: cur(MIDNIGHT), target: presetById('cyberpunk') }), { lastDarkTheme: 'cyberpunk' });
    const p = recordPatch({ current: cur(MIDNIGHT), target: ARCTIC });
    assert.deepEqual(p, { lastLightTheme: 'arctic-frost', lastDarkTheme: 'midnight' });
    assert.deepEqual(Object.keys(p), ['lastLightTheme', 'lastDarkTheme']);
    assert.deepEqual(recordPatch({ current: cur(customs[0]), target: SOFT }), { lastLightTheme: 'soft-light', lastDarkTheme: 'dark1' });
  });

  test('recordPatch: the fallback (an unknown stored id) is never recorded; a default or page theme is', () => {
    assert.deepEqual(recordPatch({ current: cur(MIDNIGHT, 'fallback'), target: SOFT }), { lastLightTheme: 'soft-light' });
    assert.deepEqual(recordPatch({ current: cur(MIDNIGHT, 'default'), target: SOFT }), { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' });
    assert.deepEqual(recordPatch({ current: cur(MIDNIGHT, 'page'), target: SOFT }), { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' });
  });
});

describe('applyTheme and swatchesOf', () => {
  const customs = customThemesOf(v2themes);

  test('every theme is applied with all of its values: Midnight and Soft Light too, the mode and the meta last', () => {
    for (const p of PRESETS) {
      const { doc, style, meta } = fakeDoc();
      applyTheme(doc, p);
      for (const name of Object.keys(p.vars)) assert.equal(style.get(name), p.vars[name], `${p.id} ${name}`);
      assert.equal(style.get('--on-primary'), p.onPrimary);
      assert.equal(style.get('--on-primary-500'), p.onPrimary500);
      assert.equal(style.get('--danger'), p.tokens['--danger']);
      assert.equal(style.has('--card-shadow'), false);
      assert.equal(doc.documentElement.dataset.theme, p.mode);
      assert.equal(meta.content, p.mode === 'dark' ? 'dark' : 'only light');
    }
  });

  test("a previous theme's --card-shadow and --danger are removed before the next apply", () => {
    const { doc, style } = fakeDoc();
    applyTheme(doc, customs[1]); // th2: a shadow, five vars
    assert.equal(style.get('--card-shadow'), '0 8px 24px rgba(0, 0, 0, 0.35)');
    applyTheme(doc, presetById('solar-warm'));
    assert.equal(style.has('--card-shadow'), false);
    assert.equal(style.get('--danger'), '#fca5a5');
    applyTheme(doc, MIDNIGHT);
    assert.equal(style.has('--danger'), false);
    applyTheme(doc, customs[1]);
    applyTheme(doc, customs[0]); // th1 has eleven vars and no shadow
    assert.equal(style.has('--card-shadow'), false);
  });

  test("a custom theme sets its own vars and button text only: nothing else of a previous theme survives", () => {
    const { doc, style } = fakeDoc();
    applyTheme(doc, ARCTIC);
    applyTheme(doc, customs[1]);
    assert.deepEqual([...style.keys()].filter((k) => !k.startsWith('--on-')).sort(), ['--accent', '--bg', '--card-shadow', '--primary', '--surface', '--text']);
    assert.equal(style.has('--on-primary-500'), false, 'th2 has no --primary-500: the mode\'s token applies');
    assert.ok(ENGINE_PROPS.every((n) => !style.has(n) || ['--accent', '--bg', '--card-shadow', '--primary', '--surface', '--text', '--on-primary'].includes(n)));
  });

  // Changes on purpose in v1.6.1: --knob-on and --day-ring
  test('ENGINE_PROPS is the eleven theme variables and six derived tokens, and covers every preset token', () => {
    assert.equal(ENGINE_PROPS.length, 17);
    for (const name of ['--knob-on', '--day-ring']) assert.ok(ENGINE_PROPS.includes(name), name);
    assert.ok(Object.isFrozen(ENGINE_PROPS));
    for (const p of PRESETS) for (const name of Object.keys(p.tokens)) assert.ok(ENGINE_PROPS.includes(name), name);
    for (const name of ['--on-primary', '--on-primary-500', '--danger', '--card-shadow', '--bg', '--border']) assert.ok(ENGINE_PROPS.includes(name));
  });

  test('applyTheme refuses a bad document or theme before changing anything', () => {
    const { doc, style } = fakeDoc();
    assert.throws(() => applyTheme(null, MIDNIGHT), TypeError);
    assert.throws(() => applyTheme({ documentElement: {} }, MIDNIGHT), TypeError);
    assert.throws(() => applyTheme(doc, null), TypeError);
    assert.equal(style.size, 0);
  });

  test("swatchesOf: --bg, --surface, --primary, --accent; a missing one comes from the mode's preset", () => {
    assert.deepEqual(swatchesOf(SOFT), ['#f6f7fb', '#ffffff', '#6d28d9', '#047857']);
    assert.deepEqual(swatchesOf(customs[1]), [customs[1].vars['--bg'], customs[1].vars['--surface'], customs[1].vars['--primary'], customs[1].vars['--accent']]);
    const darkEmpty = { mode: 'dark', vars: { '--primary': '#123456' } };
    assert.deepEqual(swatchesOf(darkEmpty), [MIDNIGHT.vars['--bg'], MIDNIGHT.vars['--surface'], '#123456', MIDNIGHT.vars['--accent']]);
    assert.deepEqual(swatchesOf({ mode: 'light', vars: {} }), [SOFT.vars['--bg'], SOFT.vars['--surface'], SOFT.vars['--primary'], SOFT.vars['--accent']]);
  });
});

// ---------- the engine ----------

describe('createThemeEngine: attach, refresh and other tabs', () => {
  test('before attach the engine is Midnight by default and has applied nothing', () => {
    const page = fakeDoc();
    const engine = createThemeEngine(page.doc);
    assert.deepEqual({ ...engine.current() }, { theme: MIDNIGHT, source: 'default' });
    assert.equal(page.style.size, 0);
    assert.deepEqual(page.log, []);
    assert.deepEqual({ presets: engine.themes().presets, customs: engine.themes().customs }, { presets: PRESETS, customs: [] });
  });

  test('attach reads the stored theme, applies it and writes nothing, whatever the stored values are', () => {
    for (const [stored, id, source] of [
      [{}, 'midnight', 'default'],
      [{ [KEYS.activeTheme]: 'solar-warm' }, 'solar-warm', 'stored'],
      [{ [KEYS.activeTheme]: 'nope' }, 'midnight', 'fallback'],
      [{ [KEYS.activeTheme]: 'x'.repeat(201) }, 'midnight', 'fallback'],
      [{ [KEYS.activeTheme]: TH2, [KEYS.themes]: '{' }, 'midnight', 'fallback'],
      [{ [KEYS.activeTheme]: TH2, [KEYS.themes]: json(v2themes) }, TH2, 'stored'],
      [{ [KEYS.activeTheme]: TH2, [KEYS.themes]: json([null]) }, 'midnight', 'fallback'],
      [{ [KEYS.activeTheme]: 'arctic-frost', [KEYS.settings]: '{' }, 'arctic-frost', 'stored'],
    ]) {
      const { engine, world, page } = rig({ stored, connect: false });
      assert.equal(engine.current().theme.id, id, json(stored));
      assert.equal(engine.current().source, source, json(stored));
      assert.deepEqual(world.writes, [], 'no set and no remove');
      assert.equal(page.doc.documentElement.dataset.theme, engine.current().theme.mode);
    }
  });

  test('a read that throws counts as absent: Midnight by default, no customs', () => {
    const page = fakeDoc();
    const world = fakeLocal({ [KEYS.activeTheme]: 'solar-warm' });
    world.local.throwOn = KEYS.activeTheme;
    const engine = createThemeEngine(page.doc);
    engine.attach(world.local);
    assert.equal(engine.current().source, 'default');
    world.local.throwOn = KEYS.themes;
    engine.refresh();
    assert.deepEqual(engine.themes().customs, []);
  });

  test('attach twice and a bad adapter are TypeErrors; a bad document too', () => {
    const { engine, world } = rig({ connect: false });
    assert.throws(() => engine.attach(world.local), TypeError);
    assert.throws(() => createThemeEngine(null).attach, TypeError);
    assert.throws(() => createThemeEngine(fakeDoc().doc).attach({ get() {} }), TypeError);
    assert.throws(() => createThemeEngine(fakeDoc().doc).attach(null), TypeError);
    assert.throws(() => engine.connect({}), TypeError);
    assert.throws(() => engine.onApply(5), TypeError);
  });

  test('a change of the active key, the themes key, the settings key or a key-less event applies again; another key does nothing', () => {
    const { engine, world, page } = rig({ connect: false });
    const applied = [];
    engine.onApply((c) => applied.push(c.theme.id));
    world.data.set(KEYS.activeTheme, 'cyberpunk');
    world.emit({ key: KEYS.activeTheme, oldValue: null, newValue: 'cyberpunk' });
    assert.deepEqual(applied, ['cyberpunk']);
    assert.equal(page.doc.documentElement.dataset.theme, 'dark');
    world.data.set(KEYS.activeTheme, 'arctic-frost');
    world.emit({ key: null });
    assert.deepEqual(applied, ['cyberpunk', 'arctic-frost']);
    world.data.set(KEYS.themes, json(v2themes));
    world.data.set(KEYS.activeTheme, TH2);
    world.emit({ key: KEYS.themes });
    assert.equal(engine.current().theme.id, TH2);
    world.emit({ key: KEYS.settings });
    assert.equal(applied.length, 4);
    world.emit({ key: 'hw.tasks' });
    world.emit({ key: 'hw.sort' });
    assert.equal(applied.length, 4);
    assert.deepEqual(world.writes, [], 'an event never writes');
    assert.equal(engine.themes().customs.length, 3);
  });

  test('onApply returns an unsubscribe function, and a listener that throws does not stop the others', (t) => {
    const timers = [];
    t.mock.method(globalThis, 'setTimeout', (fn) => { timers.push(fn); return 0; });
    const { engine, world } = rig({ connect: false });
    const seen = [];
    engine.onApply(() => { throw new Error('boom'); });
    const off = engine.onApply((c) => seen.push(c.theme.id));
    world.data.set(KEYS.activeTheme, 'cyberpunk');
    world.emit({ key: KEYS.activeTheme });
    assert.deepEqual(seen, ['cyberpunk']);
    assert.equal(timers.length, 1, 'the error is thrown again from a timer');
    assert.throws(timers[0], /boom/);
    off();
    world.emit({ key: KEYS.activeTheme });
    assert.deepEqual(seen, ['cyberpunk']);
  });

  test("refresh replaces a theme that is set only on this page by the stored one", async () => {
    const { engine, world } = rig({ connect: false, stored: { [KEYS.activeTheme]: 'solar-warm' } });
    await engine.pick('arctic-frost');
    assert.equal(engine.current().source, 'page');
    engine.refresh();
    assert.deepEqual([engine.current().theme.id, engine.current().source], ['solar-warm', 'stored']);
    assert.deepEqual(world.writes, []);
  });
});

describe('pick', () => {
  test('without connect the pick applies at once and is page-only; nothing is written', async () => {
    const { engine, world, page } = rig({ connect: false });
    const res = await engine.pick('solar-warm');
    assert.deepEqual({ ...res }, { status: 'page-only' });
    assert.equal(page.style.get('--danger'), '#fca5a5');
    assert.equal(engine.current().source, 'page');
    assert.deepEqual(world.writes, []);
  });

  test('a pick applies before the store settles, then stores both keys through one run named theme (kind save) and is saved', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { engine, world, page, store } = rig({ store: { gate: () => gate } });
    const promise = engine.pick('solar-warm');
    assert.equal(page.style.get('--bg'), presetById('solar-warm').vars['--bg'], 'applied at once');
    assert.equal(world.data.has(KEYS.activeTheme), false, 'not stored yet');
    release();
    assert.deepEqual({ ...(await promise) }, { status: 'saved' });
    assert.deepEqual(store.calls, [{ name: 'theme', opts: { kind: 'save' } }]);
    assert.equal(world.data.get(KEYS.activeTheme), 'solar-warm');
    assert.deepEqual(settingsOf(world), { lastDarkTheme: 'solar-warm' });
    assert.deepEqual(world.writes.map((w) => w[1]), [KEYS.activeTheme, KEYS.settings], 'active key first');
    assert.equal(engine.current().source, 'stored');
  });

  test('a pick of the stored theme with its slot already set is unchanged', async () => {
    const { engine } = rig({ stored: { [KEYS.activeTheme]: 'solar-warm', [KEYS.settings]: json({ lastDarkTheme: 'solar-warm' }) } });
    assert.deepEqual({ ...(await engine.pick('solar-warm')) }, { status: 'unchanged' });
    assert.equal(engine.current().source, 'stored');
  });

  test('either write landing is saved: a settings-only change, an active-only change', async () => {
    const a = rig({ stored: { [KEYS.activeTheme]: 'solar-warm' } });
    assert.equal((await a.engine.pick('solar-warm')).status, 'saved', 'settings written, active unchanged');
    const b = rig({ stored: { [KEYS.settings]: json({ lastDarkTheme: 'solar-warm' }) } });
    assert.equal((await b.engine.pick('solar-warm')).status, 'saved', 'active written, settings unchanged');
  });

  test("a refusal's reason or a failure's cause is the cause, and the page keeps the picked theme", async () => {
    for (const [outer, cause] of [
      [{ status: 'refused', reason: 'read-only', why: 'schema-newer', ctx: {} }, 'read-only'],
      [{ status: 'refused', reason: 'foreign-pending', ctx: {} }, 'foreign-pending'],
      [{ status: 'failed', cause: 'lock-wait', ctx: {} }, 'lock-wait'],
      [{ status: 'failed', cause: 'stale', ctx: {} }, 'stale'],
    ]) {
      const { engine, world } = rig({ store: { outer } });
      assert.deepEqual({ ...(await engine.pick('arctic-frost')) }, { status: 'failed', cause });
      assert.equal(engine.current().theme.id, 'arctic-frost');
      assert.equal(engine.current().source, 'page');
      assert.deepEqual(world.writes, []);
    }
  });

  test('a failed active write is failed with its cause and the settings are not attempted', async () => {
    const { engine, world } = rig({ store: { activeResult: { status: 'failed', cause: 'full', ctx: {} } } });
    assert.deepEqual({ ...(await engine.pick('arctic-frost')) }, { status: 'failed', cause: 'full' });
    assert.equal(engine.current().source, 'page');
    assert.equal(world.data.has(KEYS.settings), false);
  });

  test('a custom theme that is gone from the themes key in the lock is failed with cause gone and writes nothing', async () => {
    const { engine, world } = rig({ stored: { [KEYS.themes]: json(v2themes) } });
    assert.equal(engine.themes().customs.length, 3);
    world.data.set(KEYS.themes, json([v2themes[0]])); // another tab deleted th2 and th3 without an event reaching this page yet
    assert.deepEqual({ ...(await engine.pick(TH2)) }, { status: 'failed', cause: 'gone' });
    assert.deepEqual(world.writes, []);
    assert.equal(engine.current().theme.id, TH2, 'the page keeps it');
    const ok = await engine.pick(TH1);
    assert.equal(ok.status, 'saved');
  });

  test('a malformed settings key still saves the active key, writes nothing to it and is saved', async () => {
    const { engine, world } = rig({ stored: { [KEYS.settings]: '{' } });
    assert.deepEqual({ ...(await engine.pick('solar-warm')) }, { status: 'saved' });
    assert.equal(world.data.get(KEYS.settings), '{');
    assert.equal(world.data.get(KEYS.activeTheme), 'solar-warm');
    // and with the active value already stored, nothing landed: unchanged
    const same = rig({ stored: { [KEYS.settings]: '{', [KEYS.activeTheme]: 'solar-warm' } });
    assert.equal((await same.engine.pick('solar-warm')).status, 'unchanged');
  });

  test('a store that rejects is a failure, never a rejection', async () => {
    const { engine } = rig();
    engine.connect({ run: async () => { throw new Error('x'); } });
    assert.deepEqual({ ...(await engine.pick('solar-warm')) }, { status: 'failed', cause: 'unexpected' });
  });

  test('an id that is not a preset or a listed custom theme is a TypeError, before anything is applied', () => {
    const { engine, page } = rig();
    const before = json([...page.style]);
    for (const bad of ['nope', '', 'constructor', '__proto__', null, undefined, 5, {}]) assert.throws(() => engine.pick(bad), TypeError, String(bad));
    assert.equal(json([...page.style]), before);
  });

  test("a custom theme's pick records it in its mode's slot", async () => {
    const { engine, world } = rig({ stored: { [KEYS.themes]: json(v2themes) } });
    assert.equal((await engine.pick(TH1)).status, 'saved');
    assert.deepEqual(settingsOf(world), { lastDarkTheme: TH1 });
    assert.equal(world.data.get(KEYS.activeTheme), TH1);
  });

  test('after a saved pick the page shows what storage holds now: a write that landed meanwhile wins', async () => {
    const { engine } = rig({ store: { afterFn: (w) => w.data.set(KEYS.activeTheme, 'cyberpunk') } });
    assert.equal((await engine.pick('solar-warm')).status, 'saved');
    assert.deepEqual([engine.current().theme.id, engine.current().source], ['cyberpunk', 'stored']);
  });

  test('with two picks in flight only the last to settle refreshes: the first never shows its own value over the second', async () => {
    const gates = [];
    const { engine } = rig({ store: { gate: (n) => new Promise((r) => { gates[n - 1] = r; }) } });
    const a = engine.pick('solar-warm');
    const b = engine.pick('cyberpunk');
    gates[0]();
    await a;
    assert.equal(engine.current().theme.id, 'cyberpunk', 'the first settled; the page still shows the second pick');
    assert.equal(engine.current().source, 'page');
    gates[1]();
    await b;
    assert.deepEqual([engine.current().theme.id, engine.current().source], ['cyberpunk', 'stored']);
  });
});

describe('toggle (B12)', () => {
  const settingsAfter = (world) => settingsOf(world);

  test('Midnight, 🌗, 🌗: Soft Light and back, each recorded', async () => {
    const { engine, world } = rig();
    assert.equal((await engine.toggle()).status, 'saved');
    assert.equal(engine.current().theme.id, 'soft-light');
    assert.deepEqual(settingsAfter(world), { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' });
    assert.equal((await engine.toggle()).status, 'saved');
    assert.equal(engine.current().theme.id, 'midnight');
    assert.equal(world.data.get(KEYS.activeTheme), 'midnight');
  });

  test('pick a light preset, then toggle twice: the second toggle returns to it', async () => {
    const { engine, world } = rig();
    await engine.pick('arctic-frost');
    assert.deepEqual(settingsAfter(world), { lastLightTheme: 'arctic-frost', lastDarkTheme: 'midnight' });
    await engine.toggle();
    assert.equal(engine.current().theme.id, 'midnight');
    await engine.toggle();
    assert.equal(engine.current().theme.id, 'arctic-frost');
    assert.equal(world.data.get(KEYS.activeTheme), 'arctic-frost');
    await engine.pick('cyberpunk');
    await engine.toggle();
    assert.equal(engine.current().theme.id, 'arctic-frost');
    await engine.toggle();
    assert.equal(engine.current().theme.id, 'cyberpunk');
  });

  test('toggle reads mp.settings and the themes key at the click: another tab\'s change since the last event is honored', async () => {
    const { engine, world } = rig({ stored: { [KEYS.themes]: json(v2themes), [KEYS.settings]: json({ lastLightTheme: 'arctic-frost' }) } });
    world.data.set(KEYS.settings, json({ lastLightTheme: TH1 })); // no event delivered
    world.data.set(KEYS.themes, json([{ ...v2themes[0], vars: { ...v2themes[0].vars, '--bg': '#fafafa' } }, ...v2themes.slice(1)]));
    await engine.toggle();
    assert.equal(engine.current().theme.id, TH1, 'th1 is light now and is remembered');
    world.data.set(KEYS.themes, json([])); // deleted since
    await engine.toggle(); // back to dark: Midnight (no dark slot)
    await engine.toggle(); // to light: th1 is gone, Soft Light
    assert.equal(engine.current().theme.id, 'soft-light');
  });

  test("a remembered id whose theme now has the other mode is ignored (Soft Light)", async () => {
    const { engine } = rig({ stored: { [KEYS.themes]: json(v2themes), [KEYS.settings]: json({ lastLightTheme: TH1 }) } });
    // th1's --bg is dark in the fixture
    await engine.toggle();
    assert.equal(engine.current().theme.id, 'soft-light');
  });

  test('from the fallback (an unknown stored id) 🌗 goes to Soft Light and records only the light slot', async () => {
    const { engine, world } = rig({ stored: { [KEYS.activeTheme]: 'nope' } });
    assert.equal(engine.current().source, 'fallback');
    await engine.toggle();
    assert.deepEqual(settingsAfter(world), { lastLightTheme: 'soft-light' });
  });

  test('a malformed mp.settings: toggle goes to Soft Light, saves the active key, leaves the settings alone', async () => {
    const { engine, world } = rig({ stored: { [KEYS.settings]: '{' } });
    assert.deepEqual({ ...(await engine.toggle()) }, { status: 'saved' });
    assert.equal(engine.current().theme.id, 'soft-light');
    assert.equal(world.data.get(KEYS.settings), '{');
  });

  test('before the store is connected 🌗 changes the page and is page-only', async () => {
    const { engine, world } = rig({ connect: false });
    assert.deepEqual({ ...(await engine.toggle()) }, { status: 'page-only' });
    assert.equal(engine.current().theme.id, 'soft-light');
    assert.deepEqual(world.writes, []);
  });

  test('a read-only store: 🌗 changes the page and says why', async () => {
    const { engine } = rig({ store: { outer: { status: 'refused', reason: 'read-only', ctx: {} } } });
    assert.deepEqual({ ...(await engine.toggle()) }, { status: 'failed', cause: 'read-only' });
    assert.equal(engine.current().theme.id, 'soft-light');
    assert.equal(THEME_NOT_SAVED, "Couldn't save this theme, so it applies to this page only.");
  });
});

// ---------- the preview (v1.6.0, item 2) ----------

describe('preview and previewing', () => {
  const LIGHT_DRAFT = Object.freeze({
    vars: Object.freeze({ ...SOFT.vars, '--bg': '#fafafa', '--primary': '#fbbf24', '--primary-500': '#123456' }),
    particles: Object.freeze({ h: 10, s: 0.5, l: 0.4, opacity: 0.3 }),
    shadow: '5px 5px 14px #00000044',
  });
  const DARK_DRAFT = Object.freeze({ vars: Object.freeze({ ...MIDNIGHT.vars, '--bg': '#010203' }), particles: LIGHT_DRAFT.particles, shadow: null });
  const onPage = (page) => page.style.get('--bg');

  test('the page gets the draft as a custom theme gets its values: all of them, the mode, the button text colors and no tokens', () => {
    const { engine, page } = rig({ stored: { [KEYS.activeTheme]: 'solar-warm' } });
    assert.equal(engine.previewing(), false);
    assert.equal(engine.preview(LIGHT_DRAFT), undefined);
    assert.equal(engine.previewing(), true);
    for (const [name, value] of Object.entries(LIGHT_DRAFT.vars)) assert.equal(page.style.get(name), value, name);
    assert.equal(page.style.get('--card-shadow'), LIGHT_DRAFT.shadow);
    assert.equal(page.style.get('--on-primary'), TEXT.black);
    assert.equal(page.style.get('--on-primary-500'), TEXT.white);
    assert.equal(page.style.has('--danger'), false, "Solar Warm's token is not the preview's");
    assert.equal(page.doc.documentElement.dataset.theme, 'light');
    assert.equal(page.meta.content, 'only light');
    engine.preview(null);
    assert.equal(engine.previewing(), false);
    assert.equal(onPage(page), presetById('solar-warm').vars['--bg']);
    assert.equal(page.style.get('--danger'), '#fca5a5');
    assert.equal(page.style.has('--card-shadow'), false);
    assert.equal(page.doc.documentElement.dataset.theme, 'dark');
  });

  test('current() and themes() never see the preview', () => {
    const { engine } = rig({ stored: { [KEYS.themes]: json(v2themes), [KEYS.activeTheme]: TH2 } });
    const current = engine.current();
    const { customs } = engine.themes();
    engine.preview(LIGHT_DRAFT);
    assert.equal(engine.current(), current);
    assert.equal(engine.current().theme.id, TH2);
    assert.equal(engine.themes().customs, customs);
    assert.deepEqual(engine.themes().customs.map((t) => t.id), [TH1, TH2, TH3]);
    assert.equal(engine.themes().presets, PRESETS);
  });

  test('refresh, an event of each followed key and connect keep the preview on the page while current() follows storage; ending it shows the new theme', () => {
    const { engine, world, page } = rig({ connect: false, stored: { [KEYS.activeTheme]: 'solar-warm' } });
    engine.preview(LIGHT_DRAFT);
    world.data.set(KEYS.activeTheme, 'cyberpunk');
    engine.refresh();
    assert.equal(engine.current().theme.id, 'cyberpunk');
    assert.equal(onPage(page), '#fafafa');
    for (const [key, id] of [[KEYS.activeTheme, 'arctic-frost'], [KEYS.themes, 'solar-warm'], [KEYS.settings, 'ocean-depths'], [null, 'forest-night']]) {
      world.data.set(KEYS.activeTheme, id);
      world.emit({ key });
      assert.equal(engine.current().theme.id, id, String(key));
      assert.equal(onPage(page), '#fafafa', String(key));
      assert.equal(engine.previewing(), true, String(key));
    }
    engine.connect(fakeStore(world));
    assert.equal(onPage(page), '#fafafa');
    engine.preview(null);
    assert.equal(onPage(page), presetById('forest-night').vars['--bg']);
  });

  test('a preview that is set, changed or ended repaints with the same current() object; a refresh and a pick make a new one', async () => {
    const { engine } = rig();
    const seen = [];
    engine.onApply((c, shown) => seen.push([c, shown]));
    const first = engine.current();
    engine.preview(LIGHT_DRAFT);
    engine.preview(DARK_DRAFT);
    engine.preview(null);
    assert.equal(seen.length, 3);
    for (const [c] of seen) assert.equal(c, first);
    assert.equal(engine.current(), first);
    engine.preview(LIGHT_DRAFT);
    engine.refresh();
    const second = engine.current();
    assert.notEqual(second, first);
    assert.equal(seen.at(-1)[0], second);
    const done = engine.pick('midnight');
    assert.notEqual(engine.current(), second);
    await done;
  });

  test("onApply's second argument is the theme on the page: the preview's while there is one, else the current theme", () => {
    const { engine, world } = rig({ connect: false });
    const seen = [];
    engine.onApply((c, shown) => seen.push([c.theme, shown]));
    engine.preview(LIGHT_DRAFT);
    const [theme, shown] = seen.at(-1);
    assert.equal(theme, MIDNIGHT);
    assert.deepEqual({ ...shown.vars }, { ...LIGHT_DRAFT.vars });
    assert.deepEqual({ ...shown.particles }, { ...LIGHT_DRAFT.particles });
    assert.equal(shown.shadow, LIGHT_DRAFT.shadow);
    assert.equal(shown.mode, 'light');
    world.data.set(KEYS.activeTheme, 'cyberpunk');
    world.emit({ key: KEYS.activeTheme });
    assert.equal(seen.at(-1)[0], presetById('cyberpunk'));
    assert.equal(seen.at(-1)[1], shown, 'the preview, not the theme another tab picked');
    engine.preview(null);
    assert.equal(seen.at(-1)[1], presetById('cyberpunk'));
  });

  test('null without a preview, the first time or twice after one, repaints nothing', () => {
    const { engine, page } = rig();
    let calls = 0;
    engine.onApply(() => { calls += 1; });
    const painted = page.log.length;
    engine.preview(null);
    assert.equal(page.log.length, painted);
    engine.preview(DARK_DRAFT);
    engine.preview(null);
    const after = page.log.length;
    engine.preview(null);
    assert.equal(page.log.length, after);
    assert.equal(calls, 2);
    assert.equal(engine.previewing(), false);
  });

  test('invalid values of a draft never reach <html>', () => {
    const { engine, page } = rig({ connect: false });
    const particles = [];
    engine.onApply((c, shown) => particles.push({ ...shown.particles }));
    engine.preview({
      vars: { '--bg': 'url(http://x)', '--text': 'red', '--surface': '#111111', '--link': 'var(--text)', '--accent': '#fff; x: y', '--evil': '#ffffff', color: '#ffffff', '--card-shadow': '0 0 4px #000000' },
      particles: { h: 999, s: 'x', l: 0.5 },
      shadow: 'calc(1px) red',
    });
    assert.deepEqual([...page.style], [['--surface', '#111111']]);
    assert.deepEqual(particles, [{ ...MIDNIGHT.particles, l: 0.5 }]);
  });

  test('anything but null and { vars, particles, shadow } is a TypeError that names preview, and changes nothing', () => {
    const { engine, page } = rig();
    engine.preview(DARK_DRAFT);
    const style = json([...page.style]);
    const ok = { vars: {}, particles: {}, shadow: null };
    for (const bad of [undefined, 0, false, '', 'secret', [], {}, { ...ok, vars: undefined }, { ...ok, vars: [] }, { ...ok, vars: 'secret' },
      { ...ok, particles: null }, { ...ok, particles: 5 }, { ...ok, shadow: undefined }, { ...ok, shadow: 5 }]) {
      assert.throws(() => engine.preview(bad), (e) => e instanceof TypeError && /^preview:/.test(e.message) && !/secret/.test(e.message), json(bad));
    }
    assert.equal(json([...page.style]), style);
    assert.equal(engine.previewing(), true);
  });

  test('pick ends the preview, and the settings patch comes from the current theme, not the shown one', async () => {
    const { engine, world, page } = rig();
    engine.preview(LIGHT_DRAFT);
    const done = engine.pick('solar-warm');
    assert.equal(engine.previewing(), false);
    assert.equal(onPage(page), presetById('solar-warm').vars['--bg']);
    await done;
    assert.deepEqual(settingsOf(world), { lastDarkTheme: 'solar-warm' });
  });

  test('🌗 ends the preview and leaves from the current theme, not the preview', async () => {
    const { engine, world, page } = rig();
    engine.preview(LIGHT_DRAFT); // a light preview over Midnight: from the shown theme 🌗 would go to a dark one
    const done = engine.toggle();
    assert.equal(engine.previewing(), false);
    assert.equal(engine.current().theme.id, 'soft-light');
    assert.equal(onPage(page), SOFT.vars['--bg']);
    await done;
    assert.deepEqual(settingsOf(world), { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' });
  });

  test('a pick that throws leaves the preview', () => {
    const { engine, page } = rig();
    engine.preview(LIGHT_DRAFT);
    assert.throws(() => engine.pick('nope'), TypeError);
    assert.equal(engine.previewing(), true);
    assert.equal(onPage(page), '#fafafa');
  });

  test('a preview reads and writes no storage', () => {
    const { engine, world, store } = rig({ stored: { [KEYS.themes]: json(v2themes) } });
    const reads = world.reads.length;
    engine.preview(LIGHT_DRAFT);
    engine.preview(DARK_DRAFT);
    engine.preview(null);
    assert.equal(world.reads.length, reads);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
  });
});

// ---------- Force Dark (v1.6.1, item 4) ----------

/** The property values v1.6.0 set for a theme, as `[name, value]` pairs sorted by name. */
function plainValuesOf(theme) {
  const out = { ...theme.vars };
  if (theme.onPrimary !== undefined) out['--on-primary'] = theme.onPrimary;
  if (theme.onPrimary500 !== undefined) out['--on-primary-500'] = theme.onPrimary500;
  Object.assign(out, theme.tokens);
  if (typeof theme.shadow === 'string') out['--card-shadow'] = theme.shadow;
  return Object.entries(out).sort();
}

const custom = (id, vars) => ({ id, name: id, vars });
const MINE = json([custom('light1', { '--bg': '#f0f0f0' }), custom('dark1', { '--bg': '#101010' })]);
const LIGHT_PREVIEW = Object.freeze({ vars: Object.freeze({ ...SOFT.vars, '--bg': '#fafafa' }), particles: SOFT.particles, shadow: null });
const DARK_PREVIEW = Object.freeze({ vars: Object.freeze({ ...MIDNIGHT.vars, '--bg': '#010203' }), particles: MIDNIGHT.particles, shadow: null });
const activeIs = (id, extra = {}) => ({ [KEYS.activeTheme]: id, ...extra });
const remembering = (id, dark) => activeIs(id, { [KEYS.settings]: json({ lastDarkTheme: dark }) });

describe('Force Dark: applyTheme and swatchesOf', () => {
  const themes = () => [...PRESETS, ...customThemesOf(v2themes), ...customThemesOf(json2(MINE))];
  const json2 = (s) => JSON.parse(s);

  test('without forcing: exactly the values v1.6.0 set, and the two new properties only removed, also after a forced apply', () => {
    for (const theme of themes()) {
      const { doc, style, log } = fakeDoc();
      applyTheme(doc, theme);
      assert.deepEqual([...style].sort(), plainValuesOf(theme), theme.id);
      assert.deepEqual(log.filter(([, name]) => name === '--knob-on' || name === '--day-ring'), [['remove', '--knob-on'], ['remove', '--day-ring']], theme.id);
      applyTheme(doc, theme, true);
      assert.ok(style.has('--knob-on') && style.has('--day-ring'), theme.id);
      applyTheme(doc, theme, false);
      assert.deepEqual([...style].sort(), plainValuesOf(theme), theme.id);
    }
  });

  test('while forcing the eleven values replace the theme\'s own; every other value stays', () => {
    for (const theme of PRESETS.filter((t) => t.mode === 'dark')) {
      const { doc, style } = fakeDoc();
      applyTheme(doc, theme, true);
      const v = theme.vars;
      const want = Object.fromEntries(plainValuesOf(theme));
      Object.assign(want, {
        '--text': fdText(v['--text']), '--link': fdText(v['--link']), '--muted': fdBg(fdText(v['--muted'])), '--accent': fdBg(fdText(v['--accent'])),
        '--primary': fdBg(v['--primary']), '--primary-500': fdBg(v['--primary-500']), '--border': fdBg(v['--border']),
        '--on-primary': fdFg(fdBg(v['--primary'])), '--on-primary-500': fdFg(fdBg(v['--primary-500'])),
      });
      const got = Object.fromEntries(style);
      const { '--knob-on': knob, '--day-ring': ring, ...rest } = got;
      assert.deepEqual(rest, want, theme.id);
      assert.match(knob, /^#[0-9a-f]{6}$/, theme.id);
      assert.match(ring, /^#[0-9a-f]{6}$/, theme.id);
    }
    const solar = fakeDoc();
    applyTheme(solar.doc, presetById('solar-warm'), true);
    assert.equal(solar.style.get('--accent'), '#fa7b22');
    assert.equal(solar.style.get('--border'), presetById('solar-warm').vars['--border']);
    const high = fakeDoc();
    applyTheme(high.doc, presetById('high-contrast'), true);
    assert.equal(high.style.get('--border'), '#cdcdcd', 'a white border is also the month grid\'s line color, a background');
    assert.equal(solar.style.get('--day-ring'), '#f2cc6e');
    assert.equal(solar.style.get('--on-primary-500'), '#00fa00');
    assert.equal(solar.style.get('--knob-on'), TEXT.black);
    const coffee = fakeDoc();
    applyTheme(coffee.doc, presetById('coffee-house'), true);
    assert.equal(coffee.style.get('--knob-on'), TEXT.black);
    const midnight = fakeDoc();
    applyTheme(midnight.doc, MIDNIGHT, true);
    assert.equal(midnight.style.get('--knob-on'), '#cdcdcd');
    assert.equal(midnight.style.get('--day-ring'), '#a682f1');
  });

  test('a variable a custom theme lacks counts as Midnight\'s; a pale --primary-500 is scaled, with forced black on it and a black knob; pale accent and muted fills too', () => {
    const [bare, pale] = customThemesOf([custom('bare', {}), custom('pale', { '--primary-500': '#fde68a', '--accent': '#fef9c3', '--muted': '#fef9c3' })]);
    const a = fakeDoc();
    applyTheme(a.doc, bare, true);
    const want = Object.fromEntries([...Object.keys(MIDNIGHT.vars)].filter((n) => ['--text', '--link', '--muted', '--accent', '--primary', '--primary-500', '--border'].includes(n)).map((n) => [n, MIDNIGHT.vars[n]]));
    assert.deepEqual(Object.fromEntries(a.style), {
      ...want, '--on-primary': TEXT.white, '--on-primary-500': TEXT.white, '--knob-on': '#cdcdcd', '--day-ring': '#a682f1',
    });
    const b = fakeDoc();
    applyTheme(b.doc, pale, true);
    assert.equal(b.style.get('--primary-500'), fdBg('#fde68a'));
    assert.notEqual(b.style.get('--primary-500'), '#fde68a');
    assert.equal(b.style.get('--on-primary-500'), '#00fa00');
    assert.equal(b.style.get('--knob-on'), TEXT.black);
    // accent and muted are fills as well as text: a pale one is scaled as a background too, and only while forcing
    for (const name of ['--accent', '--muted']) assert.equal(b.style.get(name), '#d5d0a3', name);
    applyTheme(b.doc, pale, false);
    for (const name of ['--accent', '--muted']) assert.equal(b.style.get(name), '#fef9c3', name);
  });

  test("swatchesOf while forcing is each color as a background: a light theme's tile stays light", () => {
    assert.deepEqual(swatchesOf(SOFT, true), swatchesOf(SOFT).map(fdBg));
    assert.equal(swatchesOf(SOFT, true)[1], '#cdcdcd');
    assert.equal(swatchesOf(SOFT, true)[2], '#6d28d9');
    assert.deepEqual(swatchesOf(SOFT, false), ['#f6f7fb', '#ffffff', '#6d28d9', '#047857']);
    assert.deepEqual(swatchesOf({ mode: 'light', vars: {} }, true), swatchesOf(SOFT, true));
  });
});

describe('Force Dark: the fallback', () => {
  const shownId = (engine) => engine.shown().id;

  test('without forcing, with a window or without one, the theme is shown as it is', () => {
    for (const forced of [undefined, false]) {
      const { engine, page } = rig({ stored: activeIs('soft-light'), forced });
      assert.equal(engine.forced(), false);
      assert.equal(engine.shown(), SOFT);
      assert.equal(page.style.get('--bg'), SOFT.vars['--bg']);
      assert.equal(page.style.has('--knob-on'), false);
    }
    const { engine, win } = rig({ stored: activeIs('soft-light'), forced: true, attach: false });
    win.state.highContrast = true;
    engine.attach(fakeLocal(activeIs('soft-light')).local);
    assert.equal(engine.forced(), false, 'Windows High Contrast is not forced dark');
  });

  test('a light theme, preset or custom, gives way to Midnight on the page only; current() stays the choice and nothing is written', () => {
    for (const id of ['soft-light', 'light1']) {
      const seen = [];
      const { engine, page, world, store } = rig({ stored: activeIs(id, { [KEYS.themes]: MINE }), forced: true });
      engine.onApply((c, shown) => seen.push([c.theme.id, shown.id]));
      assert.equal(engine.forced(), true);
      assert.equal(engine.current().theme.id, id);
      assert.equal(engine.shown(), MIDNIGHT);
      assert.equal(page.doc.documentElement.dataset.theme, 'dark');
      assert.equal(page.meta.content, 'dark');
      assert.equal(page.style.get('--bg'), MIDNIGHT.vars['--bg']);
      assert.equal(page.style.get('--knob-on'), '#cdcdcd', 'the fallback wears the corrected values');
      engine.refresh();
      assert.deepEqual(seen, [[id, 'midnight']]);
      assert.deepEqual(world.writes, []);
      assert.deepEqual(store.calls, []);
    }
  });

  test('a dark theme and a dark preview stay; a light preview falls back to the current theme when it is dark, else to the remembered one', () => {
    const dark = rig({ stored: activeIs('cyberpunk'), forced: true });
    assert.equal(dark.engine.shown(), presetById('cyberpunk'));
    assert.equal(dark.page.style.get('--bg'), presetById('cyberpunk').vars['--bg']);
    dark.engine.preview(LIGHT_PREVIEW);
    assert.equal(dark.engine.shown(), presetById('cyberpunk'));
    assert.equal(dark.page.style.get('--bg'), presetById('cyberpunk').vars['--bg']);
    assert.equal(dark.engine.previewing(), true);
    const light = rig({ stored: remembering('soft-light', 'ocean-depths'), forced: true });
    light.engine.preview(DARK_PREVIEW);
    assert.equal(light.page.style.get('--bg'), '#010203');
    light.engine.preview(LIGHT_PREVIEW);
    assert.equal(shownId(light.engine), 'ocean-depths');
    light.engine.preview(null);
    assert.equal(shownId(light.engine), 'ocean-depths');
  });

  test('the remembered dark theme: a preset or a listed dark custom one; else (deleted, light, none, unreadable) Midnight', () => {
    for (const [settings, want] of [
      [json({ lastDarkTheme: 'ocean-depths' }), 'ocean-depths'], [json({ lastDarkTheme: 'dark1' }), 'dark1'], [json({ lastDarkTheme: 'gone' }), 'midnight'],
      [json({ lastDarkTheme: 'light1' }), 'midnight'], [json({ lastDarkTheme: 'arctic-frost' }), 'midnight'], [json({}), 'midnight'], ['{', 'midnight'], ['5', 'midnight'],
    ]) {
      const { engine } = rig({ stored: activeIs('soft-light', { [KEYS.themes]: MINE, [KEYS.settings]: settings }), forced: true });
      assert.equal(shownId(engine), want, settings);
    }
    assert.equal(shownId(rig({ stored: activeIs('soft-light'), forced: true }).engine), 'midnight');
  });

  test('a remembered theme changed with no event is read again when a look finds that forcing has started', () => {
    const { engine, world, win } = rig({ stored: remembering('soft-light', 'ocean-depths'), forced: false });
    world.data.set(KEYS.settings, json({ lastDarkTheme: 'cyberpunk' }));
    win.state.forced = true;
    win.fire('focus');
    assert.equal(shownId(engine), 'cyberpunk');
    assert.deepEqual(world.writes, []);
  });

  test('a remembered theme another tab changes while the page is forced is read again at that event\'s refresh', () => {
    const { engine, world } = rig({ stored: remembering('soft-light', 'ocean-depths'), forced: true });
    assert.equal(shownId(engine), 'ocean-depths');
    world.data.set(KEYS.settings, json({ lastDarkTheme: 'cyberpunk' }));
    world.emit({ key: KEYS.settings });
    assert.equal(shownId(engine), 'cyberpunk');
    assert.deepEqual(world.writes, []);
  });

  test('a light pick from a dark theme: every paint during and after its save shows that dark theme, though the page refreshes inside the write', async () => {
    const holder = {};
    const { engine, world } = rig({ stored: remembering('cyberpunk', 'ocean-depths'), forced: true, store: { afterActive: () => holder.engine.refresh() } });
    holder.engine = engine;
    const seen = [];
    engine.onApply((c, shown) => seen.push([c.theme.id, shown.id]));
    assert.deepEqual({ ...(await engine.pick('soft-light')) }, { status: 'saved' });
    assert.ok(seen.length >= 3, 'the pick, the refresh inside the write and the one after the save');
    assert.deepEqual([...new Set(seen.map(([, shown]) => shown))], ['cyberpunk']);
    assert.deepEqual([engine.current().theme.id, engine.current().source], ['soft-light', 'stored']);
    assert.deepEqual(settingsOf(world), { lastDarkTheme: 'cyberpunk', lastLightTheme: 'soft-light' });
  });

  test('attach under forcing with a light theme stored paints once, with the fallback, and the light mode is never on the page', () => {
    const { engine, win, world } = rig({ stored: activeIs('soft-light'), forced: true, attach: false });
    const seen = [];
    engine.onApply((c, shown) => seen.push([c.theme.id, shown.id]));
    engine.attach(world.local);
    assert.deepEqual(seen, [['soft-light', 'midnight']]);
    assert.deepEqual(win.modes, ['dark']);
  });

  for (const event of ['focus', 'visibilitychange', 'scheme']) {
    test(`${event}: looks again; the same answer paints nothing, a changed one paints once, with the same current() object, and writes nothing`, () => {
      const { engine, world, store, win } = rig({ stored: activeIs('soft-light'), forced: false });
      const seen = [];
      engine.onApply((c, shown) => seen.push([c, shown.id]));
      const cur = engine.current();
      win.fire(event);
      assert.deepEqual(seen, []);
      win.state.forced = true;
      assert.equal(engine.forced(), false, 'no event of its own');
      win.fire(event);
      assert.equal(engine.forced(), true);
      win.fire(event);
      win.state.forced = false;
      win.fire(event);
      assert.deepEqual(seen.map(([, id]) => id), ['midnight', 'soft-light']);
      for (const [c] of seen) assert.equal(c, cur);
      assert.equal(engine.current(), cur);
      assert.deepEqual(world.writes, []);
      assert.deepEqual(store.calls, []);
    });
  }

  test('a page that becomes hidden does not look', () => {
    const { engine, page, win } = rig({ stored: activeIs('soft-light'), forced: false });
    win.state.forced = true;
    page.doc.visibilityState = 'hidden';
    win.fire('visibilitychange');
    assert.equal(engine.forced(), false);
  });

  test('a refresh and a pick look too, before they paint', async () => {
    const { engine, win } = rig({ stored: activeIs('soft-light'), forced: false });
    const seen = [];
    engine.onApply((c, shown) => seen.push(shown.id));
    win.state.forced = true;
    engine.refresh();
    assert.deepEqual(seen, ['midnight']);
    win.state.forced = false;
    await engine.pick('arctic-frost');
    assert.equal(seen[1], 'arctic-frost');
    win.state.forced = true;
    await engine.pick('soft-light');
    assert.equal(seen.slice(2).includes('soft-light'), false);
  });

  test("another tab's and classic's changes while forcing show the fallback, with no write and no pick", () => {
    const { engine, world, store } = rig({ stored: activeIs('cyberpunk'), forced: true });
    for (const [id, key] of [['soft-light', KEYS.activeTheme], ['arctic-frost', null]]) {
      world.data.set(KEYS.activeTheme, id);
      world.emit({ key });
      assert.equal(engine.current().theme.id, id);
      assert.equal(shownId(engine), 'midnight');
    }
    assert.deepEqual(world.writes, []);
    assert.deepEqual(store.calls, []);
  });

  test('a preview over a flip: a light draft gives way and comes back', () => {
    const { engine, page, win } = rig({ stored: activeIs('soft-light'), forced: false });
    engine.preview(LIGHT_PREVIEW);
    assert.equal(page.style.get('--bg'), '#fafafa');
    win.state.forced = true;
    win.fire('focus');
    assert.equal(page.style.get('--bg'), MIDNIGHT.vars['--bg']);
    assert.equal(engine.previewing(), true);
    win.state.forced = false;
    win.fire('focus');
    assert.equal(page.style.get('--bg'), '#fafafa');
    assert.equal(shownId(engine), 'preview');
  });

  test('user colors are repainted when forcing starts, before the theme is painted, and when it stops', () => {
    const colors = new Map();
    const el = { style: { setProperty: (n, v) => colors.set(n, v), removeProperty: (n) => colors.delete(n) } };
    const { engine, win } = rig({ forced: false });
    applyUserColor(el, '#ffffff');
    const atPaint = [];
    engine.onApply(() => atPaint.push(colors.get('--c')));
    win.state.forced = true;
    engine.refresh();
    win.state.forced = false;
    engine.refresh();
    applyUserColor(el, null);
    assert.deepEqual(atPaint, ['#cdcdcd', '#ffffff']);
  });
});

describe('Force Dark: a pick and 🌗', () => {
  test('a light pick while the fallback is shown records the current theme\'s patch, never the fallback\'s', async () => {
    const a = rig({ stored: activeIs('soft-light'), forced: true });
    assert.equal((await a.engine.pick('arctic-frost')).status, 'saved');
    assert.deepEqual(settingsOf(a.world), { lastLightTheme: 'arctic-frost' });
    assert.equal(a.engine.shown(), MIDNIGHT);
    const b = rig({ stored: activeIs('soft-light'), forced: true });
    assert.equal((await b.engine.pick('midnight')).status, 'saved');
    assert.equal(b.world.data.get(KEYS.activeTheme), 'midnight');
    assert.deepEqual(settingsOf(b.world), { lastDarkTheme: 'midnight', lastLightTheme: 'soft-light' });
  });

  test('🌗 while forcing changes nothing: forced, no store call, the preview kept, no paint', async () => {
    for (const id of ['soft-light', 'midnight']) {
      const { engine, world, store, page } = rig({ stored: activeIs(id), forced: true });
      engine.preview(DARK_PREVIEW);
      const painted = page.log.length;
      const cur = engine.current();
      const res = await engine.toggle();
      assert.deepEqual({ ...res }, { status: 'forced' });
      assert.ok(Object.isFrozen(res));
      assert.equal(engine.current(), cur);
      assert.equal(engine.previewing(), true);
      assert.equal(page.log.length, painted);
      assert.deepEqual(store.calls, []);
      assert.deepEqual(world.writes, []);
    }
    assert.equal(THEME_FORCED, "Your browser is forcing dark colors on this page, so light themes can't show. 🌗 works again when it stops.");
  });

  test('🌗 that finds forcing started unnoticed shows the fallback and changes nothing else', async () => {
    const { engine, store, win } = rig({ stored: activeIs('soft-light'), forced: false });
    win.state.forced = true;
    assert.equal((await engine.toggle()).status, 'forced');
    assert.equal(engine.shown(), MIDNIGHT);
    assert.equal(win.modes.at(-1), 'dark');
    assert.deepEqual(store.calls, []);
  });

  test('forcing stopped unnoticed, a light theme chosen: the first 🌗 only shows it, the next one toggles', async () => {
    const { engine, world, store, win } = rig({ stored: activeIs('soft-light'), forced: true });
    const cur = engine.current();
    const seen = [];
    engine.onApply((c, shown) => seen.push([c, shown.id]));
    win.state.forced = false;
    assert.deepEqual({ ...(await engine.toggle()) }, { status: 'unchanged' });
    assert.deepEqual(seen, [[cur, 'soft-light']]);
    assert.equal(engine.current(), cur);
    assert.equal(win.modes.at(-1), 'light');
    assert.deepEqual(store.calls, []);
    assert.deepEqual(world.writes, []);
    assert.equal((await engine.toggle()).status, 'saved');
    assert.equal(engine.current().theme.id, 'midnight');
  });

  test('the same with a light preview over it: the preview stays and is shown', async () => {
    const { engine, store, win, page } = rig({ stored: activeIs('soft-light'), forced: true });
    engine.preview(LIGHT_PREVIEW);
    win.state.forced = false;
    assert.equal((await engine.toggle()).status, 'unchanged');
    assert.equal(page.style.get('--bg'), '#fafafa');
    assert.equal(engine.previewing(), true);
    assert.deepEqual(store.calls, []);
  });

  test('forcing stopped unnoticed with a dark theme chosen: 🌗 goes to light at once, also with a light preview that had fallen back', async () => {
    for (const draft of [null, LIGHT_PREVIEW]) {
      const { engine, world, win } = rig({ stored: activeIs('midnight'), forced: true });
      if (draft !== null) engine.preview(draft);
      win.state.forced = false;
      assert.equal((await engine.toggle()).status, 'saved');
      assert.equal(engine.current().theme.id, 'soft-light');
      assert.equal(world.data.get(KEYS.activeTheme), 'soft-light');
    }
  });
});
