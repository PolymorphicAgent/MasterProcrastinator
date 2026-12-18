// The progress of the shell (roadmap section 5 O12; v1.3.2): the thin accent bar on the header's lower edge and the labelled strip, "x / y done", for
// tasks only. The counts are pure functions of the store's item views. No DOM at import: `renderProgress` and `startToday` take the document; timers
// and the clock are the globals, looked up at call time. A caller's mistake is a TypeError naming the function and the argument, never a value.

import { formatWeekdayDate, localDate } from '../core/time.js';

/**
 * The counts of a list of item views (`store.tasks().views`): `items` all of them; `active` those not completed (events included, until v1.4.0's event
 * rules); `tasks` those whose kind is 'task' (O12: an event never counts in x / y) and `done` the completed ones among them; `percent` is
 * `done / tasks * 100`, not rounded, and 0 with no task. Frozen.
 */
export function countsOf(views) {
  if (!Array.isArray(views)) throw new TypeError('countsOf: views must be an array');
  let active = 0;
  let tasks = 0;
  let done = 0;
  for (const view of views) {
    const completed = view !== null && typeof view === 'object' && view.completed === true;
    if (!completed) active += 1;
    if (view !== null && typeof view === 'object' && view.kind === 'task') {
      tasks += 1;
      if (completed) done += 1;
    }
  }
  return Object.freeze({ items: views.length, active, tasks, done, percent: tasks === 0 ? 0 : (done / tasks) * 100 });
}

function checkCounts(fn, counts) {
  if (counts === null || typeof counts !== 'object') throw new TypeError(`${fn}: counts must be an object`);
  if (!Number.isFinite(counts.done) || !Number.isFinite(counts.tasks)) throw new TypeError(`${fn}: counts must hold the numbers done and tasks`);
}

/** The strip's label: `2 / 4 done`. */
export function progressText({ done, tasks }) {
  return `${done} / ${tasks} done`;
}

/** The progressbar's value text for assistive technology: `2 of 4 tasks done`. */
export function progressValueText({ done, tasks }) {
  return `${done} of ${tasks} tasks done`;
}

function byId(doc, fn, id) {
  const el = doc.getElementById(id);
  if (el === null) throw new TypeError(`${fn}: the page has no #${id}`);
  return el;
}

/** Draw `counts` (a `countsOf` result): the strip's text, both fills' widths and the progressbar's `aria-valuenow` and `aria-valuetext`. Writes a property only when it differs. */
export function renderProgress(doc, counts) {
  checkCounts('renderProgress', counts);
  const text = byId(doc, 'renderProgress', 'progress-text');
  const bar = byId(doc, 'renderProgress', 'progress-bar');
  const fill = byId(doc, 'renderProgress', 'progress-fill');
  const top = byId(doc, 'renderProgress', 'top-progress-fill');
  const label = progressText(counts);
  if (text.textContent !== label) text.textContent = label;
  const width = `${counts.percent}%`;
  for (const el of [fill, top]) {
    if (el.style.width !== width) el.style.width = width;
  }
  const now = String(Math.round(counts.percent));
  if (bar.getAttribute('aria-valuenow') !== now) bar.setAttribute('aria-valuenow', now);
  const valueText = progressValueText(counts);
  if (bar.getAttribute('aria-valuetext') !== valueText) bar.setAttribute('aria-valuetext', valueText);
}

/**
 * The milliseconds from the instant `ms` to the next local midnight: a pure function of the local calendar, so a day of 23 or 25 hours at a time-zone
 * change gives that day's own length.
 */
export function msToNextLocalMidnight(ms) {
  if (!Number.isFinite(ms)) throw new TypeError('msToNextLocalMidnight: ms must be a finite number');
  const now = new Date(ms);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - ms;
}

/**
 * Show today's date in the strip (`#today`, e.g. `Fri, Dec 4`), set it again a second after each local midnight and when the page becomes visible
 * again. Returns frozen { stop() }, which clears the timer and the listener.
 */
export function startToday(doc) {
  const el = byId(doc, 'startToday', 'today');
  let timer = null;
  let stopped = false;
  const show = () => {
    const text = formatWeekdayDate(localDate(Date.now()));
    if (el.textContent !== text) el.textContent = text;
  };
  const arm = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      show();
      arm();
    }, msToNextLocalMidnight(Date.now()) + 1000);
  };
  const onVisible = () => {
    if (stopped || doc.visibilityState !== 'visible') return;
    show();
    arm(); // the timer may be stale after a sleep
  };
  doc.addEventListener('visibilitychange', onVisible);
  show();
  arm();
  return Object.freeze({
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      doc.removeEventListener('visibilitychange', onVisible);
    },
  });
}
