// src/ui/settings/shadow-picker.js (v1.6.0, item 7): the theme editor's shadow direction picker, F3's circle: a line from the center to the rim with its
// arrowhead (drawn here), and the dot. A press or a drag with the primary button puts the dot at the pointer, clamped to the circle; an arrow key
// without Ctrl, Alt or Meta moves it 5 units (1 px of offset) from where it is shown. It deals in positions only: the caller turns them into a
// shadow (theme/draft.js' `shadowAt`) and gives the words for it (theme-model.js' `shadowText`).
//
//   const p = createShadowPicker(document, { label, onMove });   p.element
//   p.set(point, text)   puts the dot at `point` ({ x, y } in the circle's box of 200 by 200, as draft.js' `pointOf` gives it) and shows `text`
//   onMove(point)        the user moved the dot. Call `p.set(point, text)` inside it, at once: only then are an arrow key's words also said.
//
// The words are a visible text that describes the circle. A status node out of sight repeats them only for a move by an arrow key, never for a `set`
// of the caller's own (a load, a reset, a preview) or for a drag. Esc and every other key are left to the dialog and the browser.
//
// The one file besides ui/pointer-drag.js that follows the pointer's moves (core-greps' pointer rule names it): the drag engine takes items to
// places from a handle and reports no positions. This captures the pointer on its own svg and ends at `lostpointercapture`. It moves only its own
// dot, and it never touches storage, the clock or the theme.

import { pointOf } from '../../theme/draft.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const CENTER = 100;
/** The dot and the line stay inside this; draft.js' `shadowAt` clamps to the same circle. */
const RADIUS = 92;
/** An arrow key's step: the units of one pixel of shadow offset. */
const STEP = 5;
const ARROWS = Object.freeze({ ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] });
/** The arrowhead: its tip at the origin, pointing along x. */
const HEAD = 'M0,0 L-20,-10 L-20,10 Z';

/** How many pickers this page has made: each one's words need their own id. */
let made = 0;

function fail(fn, what) {
  return new TypeError(`${fn}: ${what}`);
}

/** The point (x, y), moved to the circle's edge when it lies outside. */
function clamped(x, y) {
  const dx = x - CENTER;
  const dy = y - CENTER;
  const dist = Math.sqrt(dx * dx + dy * dy);
  const scale = dist > RADIUS ? RADIUS / dist : 1;
  return Object.freeze({ x: CENTER + dx * scale, y: CENTER + dy * scale });
}

export function createShadowPicker(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function' || typeof doc.createElementNS !== 'function') {
    throw fail('createShadowPicker', 'doc must be a document');
  }
  if (options === null || typeof options !== 'object') throw fail('createShadowPicker', 'options must be an object');
  const { label, onMove } = options;
  if (typeof label !== 'string' || label === '') throw fail('createShadowPicker', 'label must be a text');
  if (typeof onMove !== 'function') throw fail('createShadowPicker', 'onMove must be a function');

  made += 1;
  const html = (tag, className) => {
    const el = doc.createElement(tag);
    el.className = className;
    return el;
  };
  // an svg element's `className` is read-only: every attribute goes through setAttribute
  const shape = (tag, attributes) => {
    const el = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, String(value));
    return el;
  };

  const element = html('div', 'shadow-picker');
  const caption = html('span', 'flabel');
  caption.textContent = label;
  const words = html('span', 'shp-value');
  words.id = `mp-shadow-words-${made}`;
  const status = html('span', 'shp-status');
  status.setAttribute('role', 'status');

  const svg = shape('svg', {
    class: 'shp-svg', viewBox: '0 0 200 200', role: 'application', tabindex: '0', 'aria-label': label, 'aria-describedby': words.id,
  });
  const line = shape('line', { class: 'shp-line', x1: CENTER, y1: CENTER });
  const head = shape('path', { class: 'shp-arrow', d: HEAD });
  const dot = shape('circle', { class: 'shp-dot', r: 10 });
  svg.append(
    shape('circle', { class: 'shp-circle', cx: CENTER, cy: CENTER, r: 96 }),
    shape('circle', { class: 'shp-center', cx: CENTER, cy: CENTER, r: 3 }),
    line, head, dot,
  );
  element.append(caption, svg, words, status);

  /** Where the dot is shown. */
  let at = pointOf(null);
  /** The pointer that drags, or null. */
  let drag = null;
  /** True while `onMove` runs for an arrow key. */
  let byKey = false;

  function draw() {
    const angle = Math.atan2(at.y - CENTER, at.x - CENTER);
    const x = CENTER + Math.cos(angle) * RADIUS;
    const y = CENTER + Math.sin(angle) * RADIUS;
    line.setAttribute('x2', String(x));
    line.setAttribute('y2', String(y));
    head.setAttribute('transform', `translate(${x} ${y}) rotate(${angle * 180 / Math.PI})`);
    dot.setAttribute('cx', String(at.x));
    dot.setAttribute('cy', String(at.y));
  }

  function move(point, key) {
    at = point;
    draw();
    byKey = key;
    try {
      onMove(at);
    } finally {
      byKey = false;
    }
  }

  /** The pointer's place in the circle's box, or null while the svg has no size. */
  function pointOfEvent(e) {
    const box = svg.getBoundingClientRect();
    if (!(box.width > 0 && box.height > 0)) return null;
    return clamped((e.clientX - box.left) * 200 / box.width, (e.clientY - box.top) * 200 / box.height);
  }

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.isPrimary === false) return;
    const point = pointOfEvent(e);
    if (point === null) return;
    e.preventDefault(); // no text selection under a drag; the focus is given by hand
    svg.focus({ preventScroll: true });
    try {
      svg.setPointerCapture(e.pointerId);
      drag = e.pointerId;
    } catch {
      drag = null; // without the capture nothing would end a drag: the press still places the dot
    }
    status.textContent = '';
    move(point, false);
  });
  svg.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag) return;
    const point = pointOfEvent(e);
    if (point !== null) move(point, false);
  });
  svg.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId === drag) drag = null;
  });
  svg.addEventListener('keydown', (e) => {
    if (!Object.hasOwn(ARROWS, e.key) || e.ctrlKey || e.altKey || e.metaKey) return; // Alt+Left is the browser's Back
    e.preventDefault(); // the panel never scrolls, at the rim either
    const [dx, dy] = ARROWS[e.key];
    move(clamped(at.x + dx, at.y + dy), true);
  });

  draw();

  return Object.freeze({
    element,
    set(point, text) {
      if (point === null || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw fail('set', 'point must be a point');
      if (typeof text !== 'string') throw fail('set', 'text must be a text');
      at = clamped(point.x, point.y);
      draw();
      words.textContent = text;
      if (byKey) status.textContent = text;
      else if (status.textContent !== text) status.textContent = ''; // older words must not be read as the current ones
    },
  });
}
