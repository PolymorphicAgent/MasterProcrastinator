// Settings > Appearance > Background particles (roadmap section 7 v1.3.4; the brief's item 6): F3's block with the approved-design change of
// 2026-12-04: the on/off switch, Amount as a drag bar from 0 to Max with the opacity slider's value bubble, the Max field and "Reset to 5,000".
// Text only: every string is put in the page with `textContent` or as an attribute value, and no color is written here.
//
//   const s = buildParticles(document, { particles });   s.element (append it to the Appearance panel), s.dispose()
//
// `particles` is the page's particle control (src/fx/control.js): `state()` gives `{ on, count, max, available, ... }`, `change(change, opts)` applies
// a change to the page at once and stores it (it resolves `{ status }` and never rejects), and `onChange(fn)` calls `fn(state())` after every change
// of the values and returns an unsubscribe function. A `failed` result shows PARTICLES_NOT_SAVED as an error toast. There is no `<form>` (B11).
//
// Amount: an `input` event moves the bubble and the range's `aria-valuetext` at once and applies the count to the page 150 ms after the last
// one (`save: false`, F3's live regeneration); a `change` (a release, a key step) applies and stores it. The range is not moved from the state
// while a pointer is down on it. Max: a `change` or Enter; a value that is not an integer of at least 1 puts the field back and writes nothing.

import { PARTICLES_NOT_SAVED } from '../../fx/control.js';
import { showToast } from '../toasts.js';

export const PARTICLES_TITLE = 'Background particles';
export const SWITCH_LABEL = 'Particles';
export const SWITCH_HINT = 'The original three.js field. With reduced motion it stands still.';
export const AMOUNT_LABEL = 'Amount';
export const MAX_LABEL = 'Max';
export const RESET_LABEL = 'Reset to 5,000';
export const PARTICLES_HINT = 'Amount goes from 0 to Max. Lowering Max lowers Amount with it.';
export const PARTICLES_UNAVAILABLE = "WebGL isn't available in this browser, so the particle background is off.";

/** The wait after the last `input` of the range before the page's field follows it. */
export const LIVE_MS = 150;
/** D28: the largest Max and Amount. */
const CAP = 1000000;

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

/** F3's fixed English format of a count: "5,000". */
export function formatCount(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw fail('formatCount', 'n must be a finite number');
  return n.toLocaleString('en-US');
}

/** The Max a field gives: an integer of at least 1, at most 1,000,000 (a larger one is taken as 1,000,000); anything else is null. */
export function parseMax(input) {
  if (input === null || typeof input !== 'object') throw fail('parseMax', 'input must be an input element');
  const n = input.valueAsNumber;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null;
  return Math.min(n, CAP);
}

/** The `left` of the value bubble over a range from `min` to `max`: classic's and F3's `calc(P% + (8 - P * 0.16)px)` for a 16 px thumb. */
export function bubbleLeft(value, min, max) {
  for (const [name, v] of [['value', value], ['min', min], ['max', max]]) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw fail('bubbleLeft', `${name} must be a finite number`);
  }
  const p = max <= min ? 0 : ((value - min) / (max - min)) * 100;
  return `calc(${p}% + ${8 - p * 0.16}px)`;
}

export function buildParticles(doc, options) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('buildParticles', 'doc must be a document');
  if (options === null || typeof options !== 'object') throw fail('buildParticles', 'options must be an object');
  const { particles } = options;
  if (particles === null || typeof particles !== 'object' || typeof particles.state !== 'function' || typeof particles.change !== 'function'
    || typeof particles.onChange !== 'function') {
    throw fail('buildParticles', 'particles must be a particle control');
  }

  const make = (tag, className, id) => {
    const el = doc.createElement(tag);
    if (className !== undefined) el.className = className;
    if (id !== undefined) el.id = id;
    return el;
  };

  const element = make('div', 'particle-settings');
  const title = make('h3', 'sec-title');
  title.textContent = PARTICLES_TITLE;

  // The switch: the name is the bold label alone (aria-labelledby), the hint is the description.
  const switchLabel = make('label', 'switch');
  const switchText = make('span');
  const switchName = make('b', undefined, 'particles-on-label');
  switchName.textContent = SWITCH_LABEL;
  const switchHint = make('small', undefined, 'particles-on-hint');
  switchHint.textContent = SWITCH_HINT;
  switchText.append(switchName, switchHint);
  const toggle = make('input', undefined, 'particles-on');
  toggle.type = 'checkbox';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-labelledby', 'particles-on-label');
  toggle.setAttribute('aria-describedby', 'particles-on-hint');
  switchLabel.append(switchText, toggle);

  // Amount: the range, its bubble (hidden from a screen reader: the range already says its value) and the 0 / Max ends.
  const sl = make('div', 'sl');
  const amountLabel = make('label', 'flabel');
  amountLabel.setAttribute('for', 'particles-amount');
  amountLabel.textContent = AMOUNT_LABEL;
  const slw = make('div', 'slw');
  const range = make('input', undefined, 'particles-amount');
  range.type = 'range';
  range.setAttribute('min', '0');
  range.setAttribute('step', '1');
  const bubble = make('output', 'slv');
  bubble.setAttribute('for', 'particles-amount');
  bubble.setAttribute('aria-hidden', 'true');
  slw.append(range, bubble);
  const slinfo = make('div', 'slinfo');
  slinfo.setAttribute('aria-hidden', 'true');
  const infoMin = make('span');
  infoMin.textContent = '0';
  const infoMax = make('span');
  slinfo.append(infoMin, infoMax);
  sl.append(amountLabel, slw, slinfo);

  // Max and Reset.
  const row = make('div', 'particle-row');
  const maxLabel = make('label', 'field');
  const maxName = make('span');
  maxName.textContent = MAX_LABEL;
  const maxInput = make('input', undefined, 'particles-max');
  maxInput.type = 'number';
  maxInput.setAttribute('min', '1');
  maxInput.setAttribute('max', String(CAP));
  maxInput.setAttribute('step', '1');
  maxInput.setAttribute('inputmode', 'numeric');
  maxLabel.append(maxName, maxInput);
  const reset = make('button', 'small', 'particles-reset');
  reset.type = 'button';
  reset.textContent = RESET_LABEL;
  row.append(maxLabel, reset);

  const hint = make('p', 'hint-line');
  hint.textContent = PARTICLES_HINT;
  const unavailable = make('p', 'hint-line particles-off', 'particles-unavailable');
  unavailable.textContent = PARTICLES_UNAVAILABLE;
  unavailable.hidden = true;

  element.append(title, switchLabel, sl, row, hint, unavailable);

  let disposed = false;
  let pointerDown = false;
  let liveTimer = null;

  const clearLive = () => {
    if (liveTimer !== null) {
      clearTimeout(liveTimer);
      liveTimer = null;
    }
  };

  /** Run a change and show the toast for a failed one (also after the dialog closed: the user still has to know). The control never rejects. */
  function send(change, opts) {
    let result;
    try {
      result = particles.change(change, opts);
    } catch (error) {
      // A TypeError of the control (the values are checked here before this, so only a caller's mistake): not the user's to see.
      setTimeout(() => { throw error; }, 0);
      return;
    }
    Promise.resolve(result).then((res) => {
      if (res !== null && typeof res === 'object' && res.status === 'failed') showToast(doc, { text: PARTICLES_NOT_SAVED, kind: 'error' });
    });
  }

  /** The bubble, its place and the range's spoken value for `count` over `max`. */
  function paintBubble(count, max) {
    const text = formatCount(count);
    bubble.textContent = text;
    bubble.style.setProperty('left', bubbleLeft(count, 0, max));
    range.setAttribute('aria-valuetext', text);
  }

  function sync() {
    if (disposed) return;
    const s = particles.state();
    toggle.checked = s.on === true;
    if (!pointerDown) {
      // `max` first: a range clamps its value to its max.
      range.setAttribute('max', String(s.max));
      range.value = String(s.count);
      paintBubble(s.count, s.max);
    }
    infoMax.textContent = formatCount(s.max);
    if (doc.activeElement !== maxInput) maxInput.value = String(s.max);
    const off = s.available === false;
    unavailable.hidden = !off;
    for (const control of [toggle, range, maxInput, reset]) control.disabled = off;
    if (off) {
      toggle.setAttribute('aria-describedby', 'particles-on-hint particles-unavailable');
      for (const control of [range, maxInput, reset]) control.setAttribute('aria-describedby', 'particles-unavailable');
    } else {
      toggle.setAttribute('aria-describedby', 'particles-on-hint');
      for (const control of [range, maxInput, reset]) control.removeAttribute('aria-describedby');
    }
  }

  toggle.addEventListener('change', () => send({ on: toggle.checked }));

  const amount = () => Number(range.value);
  // The value a release saved by itself (see pointerEnded); the `change` event of the same release finds it and saves nothing more.
  let releasedAt = null;
  let moved = false; // the thumb moved since the pointer went down: a hold that only waited (while another tab wrote) saves nothing
  range.addEventListener('pointerdown', () => {
    pointerDown = true;
    moved = false;
  });
  const pointerEnded = () => {
    if (!pointerDown) return;
    pointerDown = false;
    clearLive(); // a pending live apply would read the range after `sync` has put the page's value back into it
    const shownNow = particles.state();
    const value = amount();
    if (moved && (value !== shownNow.count || shownNow.source === 'page')) {
      // A release at the value the drag started from fires no `change` event, yet the page may show a live (page-only) value: save the released
      // one. The patch is null when storage already holds it, and the control's refresh then puts the page back to what is stored.
      releasedAt = value;
      send({ count: value });
    }
    sync();
  };
  range.addEventListener('pointerup', pointerEnded);
  range.addEventListener('pointercancel', pointerEnded);
  range.addEventListener('blur', pointerEnded);
  range.addEventListener('input', () => {
    releasedAt = null;
    moved = true;
    const count = amount();
    paintBubble(count, Number(range.getAttribute('max')));
    clearLive();
    liveTimer = setTimeout(() => {
      liveTimer = null;
      if (!disposed) send({ count: amount() }, { save: false });
    }, LIVE_MS);
  });
  range.addEventListener('change', () => {
    clearLive();
    pointerDown = false;
    const saved = releasedAt === amount();
    releasedAt = null;
    if (!saved) send({ count: amount() });
  });

  function commitMax() {
    const max = parseMax(maxInput);
    const current = particles.state().max;
    if (max === null) {
      maxInput.value = String(current);
      return;
    }
    maxInput.value = String(max);
    // Enter and the change event that follows it both come here: the second one finds nothing to do.
    if (max !== current) send({ max });
  }
  maxInput.addEventListener('change', commitMax);
  maxInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commitMax();
  });

  reset.addEventListener('click', () => send({ reset: true }));

  sync();
  const unsubscribe = particles.onChange(sync);

  return Object.freeze({
    element,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearLive();
      unsubscribe();
    },
  });
}
