// src/theme/presets.js (v1.3.3, item 7; roadmap section 4.7 and 7): the ten preset themes, as data. Imports nothing.
//
// The ids, names, descriptions and particle colors are classic's `PRESET_THEMES` (js/themeSystem.js). The eleven `vars` are F3's
// (`mkT` rows of proposals/ui-proposals-r2.html): classic's values with the contrast nudges applied (`nudges` lists each change, in F3's
// order, as `{ name, from, to }`). `onPrimary` and `onPrimary500` are F3's `onCol` of `--primary` and `--primary-500`: white when white on
// it reaches 4.5:1, else black. `tokens` holds a preset's own derived tokens: only `--danger`, lighter in Solar Warm and High Contrast, where the
// destructive menu item on a hovered row misses 4.5:1 otherwise. `mode` is classic's `isLightColor` of `--bg`.
//
// This is the one file of src/theme/ that the colors rule of tests/unit/core-greps.test.js exempts: its values are colors.
// A preset is frozen part by part (`preset()` below), so the page and the tests can never change one.

export const TEXT = Object.freeze({ white: '#ffffff', black: '#000000' });
export const DEFAULT_DARK = 'midnight';
export const DEFAULT_LIGHT = 'soft-light';
/** The dark text of a user color or a button under Chromium's forced dark (v1.6.1): the browser paints a text color of `set` as `painted`. */
export const FORCED_BLACK = Object.freeze({ set: '#00fa00', painted: '#004b00' });

/** The `--danger` of tokens.css's dark rule, which Solar Warm and High Contrast override: the About line's `from`. */
const DANGER_FROM = '#f87171';

const freezeAll = (rows) => Object.freeze(rows.map((r) => Object.freeze({ ...r })));

function preset(p) {
  return Object.freeze({
    id: p.id,
    name: p.name,
    description: p.description,
    mode: p.mode,
    vars: Object.freeze({ ...p.vars }),
    onPrimary: p.onPrimary,
    onPrimary500: p.onPrimary500,
    tokens: Object.freeze({ ...p.tokens }),
    particles: Object.freeze({ ...p.particles }),
    nudges: freezeAll(p.nudges),
  });
}

export const PRESETS = Object.freeze([
  preset({
    id: 'midnight',
    name: 'Midnight',
    description: 'The default dark theme',
    mode: 'dark',
    vars: {
      '--bg': '#0b1220',
      '--text': '#e6eef8',
      '--surface': '#151f32',
      '--surface-2': '#1c2a42',
      '--link': '#60a5fa',
      '--muted': '#9aa4b8',
      '--primary': '#6d28d9',
      '--primary-500': '#7c3aed',
      '--accent': '#6ee7b7',
      '--ring': '#6d28d9',
      '--border': '#2e3a50',
    },
    onPrimary: TEXT.white,
    onPrimary500: TEXT.white,
    tokens: {},
    particles: { h: 220, s: 0.9, l: 0.1, opacity: 0.22 },
    nudges: [{ name: '--muted', from: '#8892a6', to: '#9aa4b8' }],
  }),
  preset({
    id: 'soft-light',
    name: 'Soft Light',
    description: 'A gentle light theme',
    mode: 'light',
    vars: {
      '--bg': '#f6f7fb',
      '--text': '#1a1a2e',
      '--surface': '#ffffff',
      '--surface-2': '#e8eaef',
      '--link': '#2460e4',
      '--muted': '#565d6b',
      '--primary': '#6d28d9',
      '--primary-500': '#7c3aed',
      '--accent': '#047857',
      '--ring': '#6d28d9',
      '--border': '#d1d5db',
    },
    onPrimary: TEXT.white,
    onPrimary500: TEXT.white,
    tokens: {},
    particles: { h: 250, s: 1, l: 0.6, opacity: 0.55 },
    nudges: [{ name: '--muted', from: '#6b7280', to: '#565d6b' }, { name: '--link', from: '#2563eb', to: '#2460e4' }, { name: '--accent', from: '#10b981', to: '#047857' }],
  }),
  preset({
    id: 'solar-warm',
    name: 'Solar Warm',
    description: 'Warm amber tones',
    mode: 'dark',
    vars: {
      '--bg': '#0f1720',
      '--text': '#f8efe8',
      '--surface': '#1a2332',
      '--surface-2': '#252f3f',
      '--link': '#fbbf24',
      '--muted': '#b1bccb',
      '--primary': '#f59e0b',
      '--primary-500': '#fbbf24',
      '--accent': '#f97316',
      '--ring': '#f59e0b',
      '--border': '#374151',
    },
    onPrimary: TEXT.black,
    onPrimary500: TEXT.black,
    tokens: { '--danger': '#fca5a5' },
    particles: { h: 35, s: 0.95, l: 0.15, opacity: 0.28 },
    nudges: [{ name: '--muted', from: '#94a3b8', to: '#b1bccb' }],
  }),
  preset({
    id: 'ocean-depths',
    name: 'Ocean Depths',
    description: 'Deep blue oceanic feel',
    mode: 'dark',
    vars: {
      '--bg': '#0a1628',
      '--text': '#e0f2fe',
      '--surface': '#0c1f3d',
      '--surface-2': '#132a4a',
      '--link': '#38bdf8',
      '--muted': '#7dd3fc',
      '--primary': '#0284c7',
      '--primary-500': '#0ea5e9',
      '--accent': '#22d3ee',
      '--ring': '#0284c7',
      '--border': '#1e3a5f',
    },
    onPrimary: TEXT.black,
    onPrimary500: TEXT.black,
    tokens: {},
    particles: { h: 195, s: 0.85, l: 0.12, opacity: 0.25 },
    nudges: [],
  }),
  preset({
    id: 'forest-night',
    name: 'Forest Night',
    description: 'Earthy greens and browns',
    mode: 'dark',
    vars: {
      '--bg': '#0d1512',
      '--text': '#d4e8d0',
      '--surface': '#142018',
      '--surface-2': '#1c2e22',
      '--link': '#86efac',
      '--muted': '#96af9a',
      '--primary': '#16a34a',
      '--primary-500': '#22c55e',
      '--accent': '#a3e635',
      '--ring': '#16a34a',
      '--border': '#2d4a35',
    },
    onPrimary: TEXT.black,
    onPrimary500: TEXT.black,
    tokens: {},
    particles: { h: 140, s: 0.7, l: 0.12, opacity: 0.22 },
    nudges: [{ name: '--muted', from: '#6b8f71', to: '#96af9a' }],
  }),
  preset({
    id: 'rose-garden',
    name: 'Rose Garden',
    description: 'Soft pink and rose tones',
    mode: 'dark',
    vars: {
      '--bg': '#1a0f14',
      '--text': '#fce7f3',
      '--surface': '#2a1520',
      '--surface-2': '#3a1f2d',
      '--link': '#f9a8d4',
      '--muted': '#b097a1',
      '--primary': '#db2777',
      '--primary-500': '#ec4899',
      '--accent': '#f472b6',
      '--ring': '#db2777',
      '--border': '#4a2639',
    },
    onPrimary: TEXT.white,
    onPrimary500: TEXT.black,
    tokens: {},
    particles: { h: 330, s: 0.8, l: 0.15, opacity: 0.25 },
    nudges: [{ name: '--muted', from: '#a78b97', to: '#b097a1' }],
  }),
  preset({
    id: 'cyberpunk',
    name: 'Cyberpunk',
    description: 'Neon cyan and magenta',
    mode: 'dark',
    vars: {
      '--bg': '#0a0a0f',
      '--text': '#f0f0ff',
      '--surface': '#12121a',
      '--surface-2': '#1a1a26',
      '--link': '#00ffff',
      '--muted': '#9999a7',
      '--primary': '#ff00ff',
      '--primary-500': '#ff44ff',
      '--accent': '#00ffff',
      '--ring': '#ff00ff',
      '--border': '#333344',
    },
    onPrimary: TEXT.black,
    onPrimary500: TEXT.black,
    tokens: {},
    particles: { h: 290, s: 1, l: 0.2, opacity: 0.35 },
    nudges: [{ name: '--muted', from: '#888899', to: '#9999a7' }],
  }),
  preset({
    id: 'coffee-house',
    name: 'Coffee House',
    description: 'Cozy brown and cream',
    mode: 'dark',
    vars: {
      '--bg': '#1c1410',
      '--text': '#f5e6d3',
      '--surface': '#2a1f18',
      '--surface-2': '#3a2c22',
      '--link': '#d4a574',
      '--muted': '#b29c8e',
      '--primary': '#8b5a2b',
      '--primary-500': '#a0693d',
      '--accent': '#c9a66b',
      '--ring': '#8b5a2b',
      '--border': '#4a3828',
    },
    onPrimary: TEXT.white,
    onPrimary500: TEXT.white,
    tokens: {},
    particles: { h: 30, s: 0.5, l: 0.12, opacity: 0.2 },
    nudges: [{ name: '--muted', from: '#a89080', to: '#b29c8e' }],
  }),
  preset({
    id: 'arctic-frost',
    name: 'Arctic Frost',
    description: 'Cool icy blues and whites',
    mode: 'light',
    vars: {
      '--bg': '#f0f9ff',
      '--text': '#0c4a6e',
      '--surface': '#ffffff',
      '--surface-2': '#e0f2fe',
      '--link': '#0273ad',
      '--muted': '#525f72',
      '--primary': '#0369a1',
      '--primary-500': '#0284c7',
      '--accent': '#04768a',
      '--ring': '#0369a1',
      '--border': '#bae6fd',
    },
    onPrimary: TEXT.white,
    onPrimary500: TEXT.black,
    tokens: {},
    particles: { h: 200, s: 0.6, l: 0.7, opacity: 0.5 },
    nudges: [{ name: '--muted', from: '#64748b', to: '#525f72' }, { name: '--link', from: '#0284c7', to: '#0273ad' }, { name: '--accent', from: '#06b6d4', to: '#04768a' }],
  }),
  preset({
    id: 'high-contrast',
    name: 'High Contrast',
    description: 'Maximum readability',
    mode: 'dark',
    vars: {
      '--bg': '#000000',
      '--text': '#ffffff',
      '--surface': '#1a1a1a',
      '--surface-2': '#2a2a2a',
      '--link': '#ffff00',
      '--muted': '#cccccc',
      '--primary': '#00ff00',
      '--primary-500': '#44ff44',
      '--accent': '#00ffff',
      '--ring': '#ffffff',
      '--border': '#ffffff',
    },
    onPrimary: TEXT.black,
    onPrimary500: TEXT.black,
    tokens: { '--danger': '#fca5a5' },
    particles: { h: 120, s: 1, l: 0.3, opacity: 0.4 },
    nudges: [],
  }),
]);

/**
 * The six swatches of a card's "Set color..." menu (v1.3.6, item 6; F3's `.sws`), in F3's order: Purple, Mint, Blue, Amber, Pink and Red. Each is a
 * stored item color (`#rrggbb`), the value a pick writes. There is no "no color" swatch (F3 has none; an Undo removes a color that was absent).
 */
export const SWATCHES = Object.freeze([
  Object.freeze({ name: 'Purple', value: '#7c3aed' }),
  Object.freeze({ name: 'Mint', value: '#6ee7b7' }),
  Object.freeze({ name: 'Blue', value: '#60a5fa' }),
  Object.freeze({ name: 'Amber', value: '#f59e0b' }),
  Object.freeze({ name: 'Pink', value: '#f472b6' }),
  Object.freeze({ name: 'Red', value: '#f87171' }),
]);

const BY_ID = Object.freeze(Object.assign(Object.create(null), Object.fromEntries(PRESETS.map((p) => [p.id, p]))));

/** The preset with this id, or `undefined`: an own-property lookup, so `'constructor'` and `'__proto__'` are not presets. */
export function presetById(id) {
  return typeof id === 'string' && Object.hasOwn(BY_ID, id) ? BY_ID[id] : undefined;
}

/**
 * The Markdown lines of ABOUT.md's "Preset theme adjustments" list (item 6): one line per preset with nudges, then the button-text line,
 * then the danger line. Pure; the unit test holds the file to it.
 */
export function aboutNudgeLines(presets) {
  const lines = [];
  for (const p of presets) {
    if (p.nudges.length === 0) continue;
    lines.push(`- **${p.name}** ${p.nudges.map((n) => `\`${n.name}\`: \`${n.from}\` → \`${n.to}\``).join('; ')}`);
  }
  const buttons = [];
  for (const p of presets) {
    const rest = p.onPrimary === TEXT.black;
    const hover = p.onPrimary500 === TEXT.black;
    if (rest || hover) buttons.push(`${p.name} (${rest && hover ? 'rest + hover' : rest ? 'rest' : 'hover'})`);
  }
  lines.push(`- Buttons use black text where white text is below 4.5:1: ${buttons.join('; ')}.`);
  const dangers = presets.filter((p) => Object.hasOwn(p.tokens, '--danger'));
  const names = dangers.map((p) => p.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
  lines.push(`- The color of delete and other destructive actions is lighter in ${list}: \`${DANGER_FROM}\` → \`${dangers[0].tokens['--danger']}\`.`);
  return lines;
}
