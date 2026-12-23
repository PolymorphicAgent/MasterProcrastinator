// The new app's one drag engine, src/ui/pointer-drag.js (roadmap section 7 v1.3.5; v1.3.6's list and v1.5.2's calendar build on it). Pointer events only (mouse, pen
// and touch, no HTML5 drag and drop): a threshold that tells a click from a drag, a ghost that follows the pointer, a drop line between the
// items of a list or a marked drop cell, edge autoscroll and Esc to cancel. It moves nothing of the caller's: it reports where the drop goes
// and the caller commits and redraws. It reaches no store, no network and no text of its own: every string it puts in the page is an
// attribute value, and the ghost is a `cloneNode` copy without its ids, names and form references.
//
//   const drag = createPointerDrag(document, { container, item, mode, targets, onDrop, canStart, onStart, onEnd, onRefuse, insets });
//   drag.state()    'idle', 'pressed' (a press, refused or not yet decided) or 'dragging'
//   drag.cancel()   ends this engine's press (quietly) or drag (reason 'cancel'); true, or false when idle
//   drag.destroy()  ends a press quietly or a drag ('destroyed'), removes the container's listener; every later call is a no-op
//   dragActive()    true while any engine of this page is dragging
//
//   mode 'list':  onDrop({ mode, item, items, slot })   items: the targets but the source, in order; slot 0..items.length
//   mode 'cells': onDrop({ mode, item, cell, index })   index: the cell's position in `targets()`
//   onEnd({ mode, item, dropped, reason })               reason is one of END_REASONS; it follows an onStart and nothing else
//
// The pure functions are exported and unit-tested alone: pastThreshold, slotAt, cellAt, bandOf, edgeSpeed, scrollStep, lineRect,
// ghostPosition and dropPlace (the bridge to the store's move: `moveInList(list, id, dropPlace(idsWithoutSource, slot))`).
//
// A drag starts only from an element with the class `drag-handle` inside the container. A press that is not the mouse's on a handle whose
// computed `touch-action` is anything but `none` is not taken (v1.5.2: a missing value counts as `none`): there the browser scrolls, so the sheet
// alone decides where a finger or a pen drags. At most one pointer is held per page across every engine. The window is the only scroller. `requestAnimationFrame`, `cancelAnimationFrame` and `scrollBy` are the document's window's;
// `setTimeout` and `clearTimeout` are the globals, looked up at call time. A caller's mistake is a TypeError naming the function and the
// field, never a value; an error thrown by a callback is thrown again from a timer after the engine has finished its step. A callback may
// call `cancel()` or `destroy()` of its own engine (even `canStart`, `targets` and `insets`, which run mid-step): the step ends there.

import { PLACE_IDS_MAX } from '../core/schema.js';

export const HANDLE_CLASS = 'drag-handle';
export const THRESHOLD = Object.freeze({ mouse: 6, pen: 6, touch: 10 });
export const EDGE = 64;
export const MAX_SPEED = 1080;
export const MAX_FRAME_MS = 50;
export const LINE_PX = 3;
export const GHOST_OFFSET = 10;
export const CLICK_SWALLOW_MS = 1000;
export const CLASSES = Object.freeze({ source: 'dragging-src', ghost: 'drag-ghost', line: 'drop-line' });
export const ATTRS = Object.freeze({ root: 'data-dragging', target: 'data-drop-target', ghostMode: 'data-drag-mode' });
export const END_REASONS = Object.freeze([
  'drop', 'same-place', 'no-target', 'escape', 'pointercancel', 'lost', 'blur', 'hidden', 'removed', 'dialog', 'cancel', 'destroyed',
]);

// ---------- the pure geometry ----------

function finite(fn, field, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${fn}: ${field} must be a finite number`);
}

function isRecord(value) {
  return value !== null && typeof value === 'object';
}

function checkRects(fn, rects, fields) {
  if (!Array.isArray(rects)) throw new TypeError(`${fn}: rects must be an array`);
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    let ok = isRecord(r);
    if (ok) {
      for (const f of fields) {
        const v = r[f];
        if (typeof v !== 'number' || !Number.isFinite(v) || ((f === 'width' || f === 'height') && v < 0)) ok = false;
      }
    }
    if (!ok) throw new TypeError(`${fn}: rects[${i}] must have finite ${fields.join(', ')} (width and height at least 0)`);
  }
}

const kindOf = (pointerType) => (pointerType === 'touch' || pointerType === 'pen' ? pointerType : 'mouse');

/** Has a press moved far enough from its press point to be a drag? (`dx`, `dy` from the press point.) */
export function pastThreshold(dx, dy, pointerType) {
  finite('pastThreshold', 'dx', dx);
  finite('pastThreshold', 'dy', dy);
  return Math.hypot(dx, dy) >= THRESHOLD[kindOf(pointerType)];
}

/** The insertion slot for `y` among `rects` (the items but the source): the first whose middle is below `y`, else the count. */
export function slotAt(rects, y) {
  checkRects('slotAt', rects, ['top', 'height']);
  finite('slotAt', 'y', y);
  for (let i = 0; i < rects.length; i++) {
    if (y < rects[i].top + rects[i].height / 2) return i;
  }
  return rects.length;
}

/** The index of the first rect that holds the point (left and top edges in, right and bottom edges out), else -1. */
export function cellAt(rects, x, y) {
  checkRects('cellAt', rects, ['left', 'top', 'width', 'height']);
  finite('cellAt', 'x', x);
  finite('cellAt', 'y', y);
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (r.left <= x && x < r.left + r.width && r.top <= y && y < r.top + r.height) return i;
  }
  return -1;
}

/** The visible band of the viewport: `top` is the top inset, `bottom` the height less the bottom inset. A bad inset counts as 0. */
export function bandOf(viewportHeight, insets) {
  finite('bandOf', 'viewportHeight', viewportHeight);
  const inset = (name) => {
    const v = isRecord(insets) ? insets[name] : undefined;
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
  };
  return { top: inset('top'), bottom: viewportHeight - inset('bottom') };
}

/** Pixels per second to scroll for a pointer at `y`: negative up, positive down, 0 in the middle of the band, linear through each zone. */
export function edgeSpeed(y, band, edge = EDGE, max = MAX_SPEED) {
  finite('edgeSpeed', 'y', y);
  if (!isRecord(band)) throw new TypeError('edgeSpeed: band must be an object');
  finite('edgeSpeed', 'band.top', band.top);
  finite('edgeSpeed', 'band.bottom', band.bottom);
  finite('edgeSpeed', 'edge', edge);
  finite('edgeSpeed', 'max', max);
  const h = band.bottom - band.top;
  if (h <= 0) return 0;
  const e = Math.min(edge, h / 4);
  if (e <= 0) return 0;
  if (y < band.top + e) return -max * Math.min(1, (band.top + e - y) / e);
  if (y > band.bottom - e) return max * Math.min(1, (y - (band.bottom - e)) / e);
  return 0;
}

/** One frame of autoscroll: whole pixels to scroll now (`dy`) and the fraction to carry to the next frame. `dt` is in ms. */
export function scrollStep(carry, speed, dt) {
  finite('scrollStep', 'carry', carry);
  finite('scrollStep', 'speed', speed);
  finite('scrollStep', 'dt', dt);
  if (speed === 0) return { dy: 0, carry: 0 };
  const ms = Math.min(Math.max(dt, 0), MAX_FRAME_MS);
  const total = carry + (speed * ms) / 1000;
  const dy = Math.trunc(total) || 0;
  return { dy, carry: total - dy };
}

/**
 * The drop line for `slot` among `rects` (the items but the source): the middle of the gap the slot names, as { left, top, width }. The
 * first and last slots have no gap of their own: the line sits half a gap outside the list, the gap being `edgeGap` (the engine passes the
 * gap of the full target list, source included, because when the source is the second or the second-last item the gap between the rects
 * it leaves spans the source) or, without it, the gap between the first two rects (the last two for the last slot).
 */
export function lineRect(rects, slot, edgeGap) {
  checkRects('lineRect', rects, ['left', 'top', 'width', 'height']);
  if (!Number.isInteger(slot) || slot < 0 || slot > rects.length) throw new TypeError('lineRect: slot must be an integer from 0 to the count of rects');
  if (edgeGap !== undefined) finite('lineRect', 'edgeGap', edgeGap);
  const n = rects.length;
  if (n === 0) return null;
  const bottom = (r) => r.top + r.height;
  const edge = (own) => (edgeGap === undefined ? own : Math.max(0, edgeGap));
  let centre;
  if (slot === 0) {
    centre = rects[0].top - edge(n >= 2 ? Math.max(0, rects[1].top - bottom(rects[0])) : 0) / 2;
  } else if (slot === n) {
    centre = bottom(rects[n - 1]) + edge(n >= 2 ? Math.max(0, rects[n - 1].top - bottom(rects[n - 2])) : 0) / 2;
  } else {
    centre = (bottom(rects[slot - 1]) + rects[slot].top) / 2;
  }
  const ref = rects[Math.min(slot, n - 1)];
  return { left: ref.left, top: centre - LINE_PX / 2, width: ref.width };
}

/** The first gap (or the last) of the full target list, source included: what `lineRect` needs when the source sits next to an end. */
function edgeGapOf(all, last) {
  if (all.length < 2) return undefined;
  const [a, b] = last ? [all[all.length - 2], all[all.length - 1]] : [all[0], all[1]];
  return b.top - (a.top + a.height);
}

/** Where the ghost's top-left goes for the pointer at (x, y): list mode keeps the grab offset, cells mode hangs off the pointer. */
export function ghostPosition(mode, x, y, grab) {
  if (mode !== 'list' && mode !== 'cells') throw new TypeError("ghostPosition: mode must be 'list' or 'cells'");
  finite('ghostPosition', 'x', x);
  finite('ghostPosition', 'y', y);
  if (mode === 'cells') return { left: x + GHOST_OFFSET, top: y + GHOST_OFFSET };
  if (!isRecord(grab)) throw new TypeError('ghostPosition: grab must be an object');
  finite('ghostPosition', 'grab.x', grab.x);
  finite('ghostPosition', 'grab.y', grab.y);
  return { left: x - grab.x, top: y - grab.y };
}

/**
 * The drop place in `moveInList`'s format: `ids` are the ids of the drop's `items` (an entry that is not a string stands for an item
 * without an id and is skipped), `slot` an integer from 0 to their count. `before` are the ids from `slot` on, nearest first, `after`
 * those from `slot - 1` back, nearest first, each cut to PLACE_IDS_MAX.
 */
export function dropPlace(ids, slot) {
  if (!Array.isArray(ids)) throw new TypeError('dropPlace: ids must be an array');
  if (!Number.isInteger(slot) || slot < 0 || slot > ids.length) throw new TypeError('dropPlace: slot must be an integer from 0 to the count of ids');
  const before = [];
  for (let i = slot; i < ids.length && before.length < PLACE_IDS_MAX; i++) {
    if (typeof ids[i] === 'string') before.push(ids[i]);
  }
  const after = [];
  for (let i = slot - 1; i >= 0 && after.length < PLACE_IDS_MAX; i--) {
    if (typeof ids[i] === 'string') after.push(ids[i]);
  }
  return Object.freeze({ before: Object.freeze(before), after: Object.freeze(after) });
}

// ---------- the page's one held pointer, the swallowed click and the active count ----------

/** The pointer of the press or drag in progress, or of one that ended by a cancel while it is still down: { pointerId, kind, win, stop }. */
let held = null;
/** The one-shot click swallower: { remove }. */
let swallower = null;
/** How many engines are dragging. */
let draggingCount = 0;

export function dragActive() {
  return draggingCount > 0;
}

const throwLater = (err) => setTimeout(() => { throw err; }, 0);

function disarmSwallow() {
  if (swallower !== null) {
    const s = swallower;
    swallower = null;
    s.remove();
  }
}

/** A real click has its own pointerdown first and a keyboard click its keydown, so those two end the swallower, as does the timer. */
function armSwallow(win) {
  disarmSwallow();
  let timer = null;
  const onClick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    disarmSwallow();
  };
  const onOther = () => disarmSwallow();
  const s = {
    remove() {
      win.removeEventListener('click', onClick, true);
      win.removeEventListener('pointerdown', onOther, true);
      win.removeEventListener('keydown', onOther, true);
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
  swallower = s;
  win.addEventListener('click', onClick, true);
  win.addEventListener('pointerdown', onOther, true);
  win.addEventListener('keydown', onOther, true);
  timer = setTimeout(() => {
    timer = null;
    if (swallower === s) disarmSwallow();
  }, CLICK_SWALLOW_MS);
}

function releaseHeld() {
  if (held !== null) {
    const h = held;
    held = null;
    if (h.stop !== null) h.stop();
  }
}

/** After a cancel with the pointer still down: keep it held until its release, cancel or a sign that the release was missed. */
function holdAfterCancel(h) {
  const { win } = h;
  const same = (e) => isRecord(e) && e.pointerId === h.pointerId;
  const onUp = (e) => {
    if (!same(e)) return;
    releaseHeld();
    armSwallow(win);
  };
  const onCancel = (e) => {
    if (same(e)) releaseHeld();
  };
  const onBlur = () => releaseHeld();
  const onMove = (e) => {
    if (same(e) && h.kind !== 'touch' && (e.buttons & 1) === 0) releaseHeld();
  };
  const onDown = (e) => {
    if (same(e)) releaseHeld();
  };
  win.addEventListener('pointerup', onUp, true);
  win.addEventListener('pointercancel', onCancel, true);
  win.addEventListener('blur', onBlur, false);
  win.addEventListener('pointermove', onMove, true);
  win.addEventListener('pointerdown', onDown, true);
  h.stop = () => {
    win.removeEventListener('pointerup', onUp, true);
    win.removeEventListener('pointercancel', onCancel, true);
    win.removeEventListener('blur', onBlur, false);
    win.removeEventListener('pointermove', onMove, true);
    win.removeEventListener('pointerdown', onDown, true);
  };
}

// ---------- the engine ----------

/** The attributes the ghost's copy and its descendants lose: ids, names and the references that join a form or point at an id. */
const GHOST_STRIPPED = ['id', 'name', 'form', 'for', 'list', 'popovertarget', 'popovertargetaction'];
const OPTION_KEYS = ['container', 'item', 'mode', 'targets', 'onDrop', 'canStart', 'onStart', 'onEnd', 'onRefuse', 'insets'];
const OPTIONAL_FUNCTIONS = ['canStart', 'onStart', 'onEnd', 'onRefuse', 'insets'];
/** The cancels that leave the pointer down: the engine keeps it held until its release. */
const HOLDING = new Set(['escape', 'removed', 'dialog', 'cancel', 'destroyed']);

function checkOptions(doc, options) {
  const fn = 'createPointerDrag';
  if (!isRecord(doc) || !isRecord(doc.defaultView)) throw new TypeError(`${fn}: doc must be a document`);
  if (!isRecord(options)) throw new TypeError(`${fn}: options must be an object`);
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.includes(key)) throw new TypeError(`${fn}: options.${key} is not an option`);
  }
  const win = doc.defaultView;
  const { container } = options;
  if (typeof win.Element !== 'function' || !(container instanceof win.Element) || container.ownerDocument !== doc) {
    throw new TypeError(`${fn}: options.container must be an element of doc`);
  }
  const sel = options.item;
  let selectorOk = typeof sel === 'string' && sel !== '';
  if (selectorOk) {
    try {
      container.matches(sel);
    } catch {
      selectorOk = false;
    }
  }
  if (!selectorOk) throw new TypeError(`${fn}: options.item is not a selector`);
  if (options.mode !== 'list' && options.mode !== 'cells') throw new TypeError(`${fn}: options.mode must be 'list' or 'cells'`);
  if (typeof options.targets !== 'function') throw new TypeError(`${fn}: options.targets must be a function`);
  if (typeof options.onDrop !== 'function') throw new TypeError(`${fn}: options.onDrop must be a function`);
  for (const key of OPTIONAL_FUNCTIONS) {
    if (options[key] !== undefined && typeof options[key] !== 'function') throw new TypeError(`${fn}: options.${key} must be a function`);
  }
}

export function createPointerDrag(doc, options) {
  checkOptions(doc, options);
  const win = doc.defaultView;
  const { container, item: itemSelector, mode } = options;
  const { targets: targetsFn, onDrop: onDropFn } = options;
  const { canStart: canStartFn, onStart: onStartFn, onEnd: onEndFn, onRefuse: onRefuseFn, insets: insetsFn } = options;

  let destroyed = false;
  let phase = 'idle';
  /** The press in progress: { pointerId, kind, startX, startY, x, y, item, grab, width, refused }. */
  let press = null;
  /** The drag in progress: { ghost, line, marked, current, raf, carry, prevTs }. */
  let drag = null;
  let cleanups = [];

  /** Run a callback; its error is thrown again from a timer. */
  function call(fn, ...args) {
    if (fn === undefined) return { ok: true, value: undefined };
    try {
      return { ok: true, value: fn(...args) };
    } catch (err) {
      throwLater(err);
      return { ok: false, value: undefined };
    }
  }

  function listen(target, type, fn, capture = false, passive = false) {
    target.addEventListener(type, fn, passive ? { capture, passive } : capture);
    cleanups.push(() => target.removeEventListener(type, fn, capture));
  }

  function unlisten() {
    const list = cleanups;
    cleanups = [];
    for (const f of list) f();
  }

  const putImportant = (el, name, value) => el.style.setProperty(name, value, 'important');
  const px = (n) => `${n}px`;
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };

  function readBand() {
    let ins = { top: 0, bottom: 0 };
    if (insetsFn !== undefined) {
      const r = call(insetsFn);
      if (r.ok) ins = r.value;
    }
    return bandOf(win.innerHeight, ins);
  }

  function modalOpen() {
    try {
      return doc.querySelector('dialog:modal') !== null;
    } catch {
      return false;
    }
  }

  // ----- ending -----

  /** End a press that never became a drag (or a refused one), quietly: no callback, no click swallowed. */
  function endPressQuietly() {
    unlisten();
    press = null;
    phase = 'idle';
    releaseHeld();
  }

  /** End the drag: the cleanup, then the callbacks. `released` is true when the pointer's release is what ends it. */
  function finish(reason, { released = false, drop = null } = {}) {
    if (phase !== 'dragging') return;
    const d = drag;
    const p = press;
    drag = null;
    press = null;
    phase = 'idle';
    draggingCount--;
    if (d.raf !== null) win.cancelAnimationFrame(d.raf);
    d.ghost.remove();
    d.line?.remove();
    p.item.classList.remove(CLASSES.source);
    doc.documentElement.removeAttribute(ATTRS.root);
    if (d.marked !== null) d.marked.removeAttribute(ATTRS.target);
    unlisten();
    if (released) {
      releaseHeld();
      armSwallow(win);
    } else if (HOLDING.has(reason) && held !== null) {
      holdAfterCancel(held);
    } else {
      releaseHeld();
    }
    if (drop !== null) call(onDropFn, drop);
    call(onEndFn, Object.freeze({ mode, item: p.item, dropped: drop !== null, reason }));
  }

  // ----- targeting -----

  function readTargets() {
    const r = call(targetsFn);
    if (!r.ok || !Array.isArray(r.value)) {
      if (r.ok) throwLater(new TypeError('createPointerDrag: options.targets must return an array'));
      return [];
    }
    const out = [];
    r.value.forEach((el, index) => {
      if (typeof win.Element === 'function' && el instanceof win.Element && el.ownerDocument === doc && el.isConnected) out.push({ el, index });
    });
    return out;
  }

  function showLine(rect) {
    const { line } = drag;
    line.style.setProperty('left', px(rect.left));
    line.style.setProperty('top', px(rect.top));
    line.style.setProperty('width', px(rect.width));
    line.removeAttribute('hidden');
  }

  function markCell(el) {
    if (drag.marked === el) return;
    if (drag.marked !== null) drag.marked.removeAttribute(ATTRS.target);
    drag.marked = el;
    if (el !== null) el.setAttribute(ATTRS.target, '');
  }

  /**
   * One targeting. Returns { cancel } when the drag must end (`removed`, `dialog`), else { drop } (a frozen payload or null) with `same`
   * true when the pointer is over the source's own slot. Every rect is read before any style is written.
   */
  function target() {
    const src = press.item;
    if (!src.isConnected) return { cancel: 'removed' };
    if (modalOpen()) return { cancel: 'dialog' };
    const band = readBand();
    const entries = readTargets();
    // `insets` and `targets` are the caller's: one that cancels or destroys this engine has ended the drag (onEnd has run), so nothing is touched.
    if (phase !== 'dragging') return { cancel: 'cancel' };
    const { x, y } = press;
    let result;
    if (mode === 'list') {
      const cRect = rectOf(container);
      const others = entries.filter((t) => t.el !== src);
      const srcPos = entries.findIndex((t) => t.el === src);
      const ownSlot = srcPos < 0 ? null : entries.slice(0, srcPos).filter((t) => t.el !== src).length;
      const all = entries.map((t) => rectOf(t.el));
      const rects = all.filter((_, i) => entries[i].el !== src);
      let slot = null;
      let line = null;
      if (x >= cRect.left && x <= cRect.left + cRect.width && others.length > 0) {
        const yy = band.bottom > band.top ? Math.min(Math.max(y, band.top), band.bottom) : y;
        slot = slotAt(rects, yy);
        if (slot === ownSlot) slot = null;
        else line = lineRect(rects, slot, slot === 0 ? edgeGapOf(all, false) : slot === rects.length ? edgeGapOf(all, true) : undefined);
      }
      const same = others.length > 0 && x >= cRect.left && x <= cRect.left + cRect.width && slot === null;
      const ghostAt = ghostPosition(mode, x, y, press.grab);
      putImportant(drag.ghost, 'left', px(ghostAt.left));
      putImportant(drag.ghost, 'top', px(ghostAt.top));
      if (line !== null) showLine(line);
      else drag.line.setAttribute('hidden', '');
      const items = others.map((t) => t.el);
      result = slot === null ? { drop: null, same } : { drop: Object.freeze({ mode, item: src, items: Object.freeze(items), slot }), same: false };
    } else {
      const rects = entries.map((t) => rectOf(t.el));
      let hit = -1;
      if (y >= band.top && y < band.bottom) hit = cellAt(rects, x, y);
      const ghostAt = ghostPosition(mode, x, y, press.grab);
      putImportant(drag.ghost, 'left', px(ghostAt.left));
      putImportant(drag.ghost, 'top', px(ghostAt.top));
      markCell(hit < 0 ? null : entries[hit].el);
      result = hit < 0 ? { drop: null, same: false } : { drop: Object.freeze({ mode, item: src, cell: entries[hit].el, index: entries[hit].index }), same: false };
    }
    drag.current = result;
    return result;
  }

  /** Targeting after a move, a scroll or a resize: a cancel ends the drag (the pointer is still down). */
  function retarget() {
    if (phase !== 'dragging') return;
    const r = target();
    if (r.cancel !== undefined) finish(r.cancel);
  }

  // ----- autoscroll -----

  function frame(ts) {
    if (phase !== 'dragging') return;
    drag.raf = null;
    const band = readBand();
    if (phase !== 'dragging') return;
    const speed = edgeSpeed(press.y, band);
    if (speed === 0) {
      drag.carry = 0;
      drag.prevTs = null;
      return;
    }
    const dt = drag.prevTs === null ? 0 : ts - drag.prevTs;
    drag.prevTs = ts;
    const step = scrollStep(drag.carry, speed, dt);
    drag.carry = step.carry;
    if (step.dy !== 0) {
      win.scrollBy({ top: step.dy, left: 0, behavior: 'instant' });
      retarget();
      if (phase !== 'dragging') return;
    }
    if (drag.raf === null) drag.raf = win.requestAnimationFrame(frame);
  }

  function checkAutoscroll() {
    if (phase !== 'dragging' || drag.raf !== null) return;
    const band = readBand();
    if (phase !== 'dragging') return;
    if (edgeSpeed(press.y, band) === 0) return;
    drag.raf = win.requestAnimationFrame(frame);
  }

  // ----- the start -----

  function makeGhost(src) {
    const ghost = src.cloneNode(true);
    // The copy must not join the page's forms or point at its ids: no id, name, form owner, label target, datalist or popover target.
    for (const el of [ghost, ...ghost.querySelectorAll(GHOST_STRIPPED.map((a) => `[${a}]`).join(', '))]) {
      for (const a of GHOST_STRIPPED) el.removeAttribute(a);
    }
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    ghost.classList.add(CLASSES.ghost);
    ghost.setAttribute(ATTRS.ghostMode, mode);
    const at = ghostPosition(mode, press.x, press.y, press.grab);
    putImportant(ghost, 'position', 'fixed');
    putImportant(ghost, 'margin', '0');
    putImportant(ghost, 'left', px(at.left));
    putImportant(ghost, 'top', px(at.top));
    if (mode === 'list') {
      putImportant(ghost, 'width', px(press.width));
      putImportant(ghost, 'max-width', 'none');
      putImportant(ghost, 'transform', 'none');
    } else {
      putImportant(ghost, 'width', 'auto');
    }
    doc.body.append(ghost);
    return ghost;
  }

  function startDrag() {
    const src = press.item;
    const ghost = makeGhost(src);
    src.classList.add(CLASSES.source);
    doc.documentElement.setAttribute(ATTRS.root, mode);
    let line = null;
    if (mode === 'list') {
      line = doc.createElement('div');
      line.classList.add(CLASSES.line);
      line.setAttribute('aria-hidden', 'true');
      line.setAttribute('hidden', '');
      doc.body.append(line);
    }
    drag = { ghost, line, marked: null, current: null, raf: null, carry: 0, prevTs: null };
    phase = 'dragging';
    draggingCount++;
    call(onStartFn, Object.freeze({ mode, item: src }));
    if (phase !== 'dragging') return;
    retarget();
    checkAutoscroll();
  }

  /** The press passed the threshold: decide it once. */
  function decide() {
    const src = press.item;
    if (!src.isConnected || src === container || !container.contains(src)) {
      endPressQuietly();
      return;
    }
    let verdict = true;
    if (canStartFn !== undefined) {
      const r = call(canStartFn, src);
      // A canStart that cancels or destroys the engine has ended the press: no start, no refusal.
      if (phase !== 'pressed') return;
      if (!r.ok) verdict = false;
      else if (r.value === true) verdict = true;
      else if (typeof r.value === 'string' && r.value !== '') verdict = r.value;
      else {
        verdict = false;
        throwLater(new TypeError('createPointerDrag: the result of options.canStart must be true or a non-empty string'));
      }
    }
    if (verdict === true) {
      startDrag();
      return;
    }
    press.refused = true;
    if (typeof verdict === 'string') call(onRefuseFn, src, verdict);
  }

  // ----- the press's listeners -----

  const isMine = (e) => isRecord(e) && press !== null && e.pointerId === press.pointerId;

  function onMove(e) {
    if (!isMine(e)) return;
    if (press.kind !== 'touch' && (e.buttons & 1) === 0) {
      if (phase === 'dragging') finish('lost');
      else endPressQuietly();
      return;
    }
    if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      press.x = e.clientX;
      press.y = e.clientY;
    }
    if (phase === 'dragging') {
      retarget();
      checkAutoscroll();
      return;
    }
    if (press.refused) return;
    if (!pastThreshold(press.x - press.startX, press.y - press.startY, press.pointerType)) return;
    decide();
  }

  function onUp(e) {
    if (!isMine(e)) return;
    if (phase === 'pressed') {
      const refused = press.refused;
      endPressQuietly();
      if (refused) armSwallow(win);
      return;
    }
    if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      press.x = e.clientX;
      press.y = e.clientY;
    }
    const r = target();
    if (phase !== 'dragging') {
      // A callback of the targeting cancelled or destroyed the engine: this release is the held pointer's, so it ends the hold.
      releaseHeld();
      armSwallow(win);
      return;
    }
    if (r.cancel !== undefined) {
      finish(r.cancel, { released: true });
    } else if (r.drop !== null) {
      finish('drop', { released: true, drop: r.drop });
    } else {
      finish(r.same ? 'same-place' : 'no-target', { released: true });
    }
  }

  function onCancel(e) {
    if (!isMine(e)) return;
    if (phase === 'dragging') finish('pointercancel');
    else endPressQuietly();
  }

  function onKey(e) {
    if (!isRecord(e) || e.key !== 'Escape') return;
    if (phase === 'dragging') {
      e.preventDefault();
      e.stopPropagation();
      finish('escape');
    } else if (phase === 'pressed') {
      endPressQuietly();
    }
  }

  function onBlur() {
    if (phase === 'dragging') finish('blur');
    else if (phase === 'pressed') endPressQuietly();
  }

  function onVisibility() {
    if (doc.visibilityState !== 'hidden') return;
    if (phase === 'dragging') finish('hidden');
    else if (phase === 'pressed') endPressQuietly();
  }

  const prevent = (e) => e.preventDefault();
  const onScrollOrResize = () => {
    if (phase === 'dragging') retarget();
  };

  /** May a finger or a pen drag from `handle`? Not where the sheet lets the browser scroll from it (`touch-action` other than `none`). */
  function holdsStill(handle) {
    const action = win.getComputedStyle(handle).touchAction;
    return action === undefined || action === '' || action === 'none';
  }

  function onPointerDown(e) {
    if (destroyed || held !== null || phase !== 'idle') return;
    if (!isRecord(e) || e.isPrimary !== true || e.defaultPrevented) return;
    const kind = kindOf(e.pointerType);
    if (kind !== 'touch' && e.button !== 0) return;
    if (kind === 'mouse' && e.ctrlKey) return;
    const t = e.target;
    if (!isRecord(t) || typeof t.closest !== 'function') return;
    const handle = t.closest(`.${HANDLE_CLASS}`);
    if (handle === null || handle === container || !container.contains(handle)) return;
    if (kind !== 'mouse' && !holdsStill(handle)) return;
    const src = handle.closest(itemSelector);
    if (src === null || src === container || !container.contains(src)) return;
    const r = src.getBoundingClientRect();
    press = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      kind,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      item: src,
      grab: { x: e.clientX - r.left, y: e.clientY - r.top },
      width: r.width,
      refused: false,
    };
    phase = 'pressed';
    held = { pointerId: e.pointerId, kind, win, stop: null };
    listen(win, 'pointermove', onMove, true);
    listen(win, 'pointerup', onUp, true);
    listen(win, 'pointercancel', onCancel, true);
    listen(win, 'keydown', onKey, true);
    listen(win, 'blur', onBlur);
    listen(doc, 'contextmenu', prevent, true);
    listen(doc, 'dragstart', prevent, true);
    listen(doc, 'selectstart', prevent, true);
    listen(doc, 'visibilitychange', onVisibility);
    listen(win, 'scroll', onScrollOrResize, true, true);
    listen(win, 'resize', onScrollOrResize);
  }

  container.addEventListener('pointerdown', onPointerDown, { passive: true });

  function cancel() {
    if (destroyed) return false;
    if (phase === 'dragging') {
      finish('cancel');
      return true;
    }
    if (phase === 'pressed') {
      endPressQuietly();
      return true;
    }
    return false;
  }

  function destroy() {
    if (destroyed) return;
    if (phase === 'dragging') finish('destroyed');
    else if (phase === 'pressed') endPressQuietly();
    destroyed = true;
    container.removeEventListener('pointerdown', onPointerDown, false);
  }

  return Object.freeze({ state: () => (destroyed ? 'idle' : phase), cancel, destroy });
}
