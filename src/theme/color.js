// src/theme/color.js (v1.6.1, item 1): the theme's pure color functions, moved here from engine.js as they were, because engine.js imports
// forcedark.js and usercolor.js and both need them: without this file the imports would be a circle. engine.js re-exports `rgbOf`, `isLightColor`,
// `contrastRatio` and `textOn`; `luminanceOf` is for forcedark.js. No DOM, no storage, no color literal (presets.js holds `TEXT`); a caller's
// mistake is a TypeError that names the function, never a value.

import { isThemeColor } from '../core/themeschema.js';
import { TEXT } from './presets.js';

const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);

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

/** The WCAG relative luminance of a theme color; `fn` names the caller in the TypeError. */
export function luminanceOf(fn, value) {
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
