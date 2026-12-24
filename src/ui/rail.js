// src/ui/rail.js (v1.5.3, item 2; roadmap section 7): the rail right of the list at 1200 px and wider, and below that width the same content as a collapsible block
// above the list: the upcoming events, and this week as a strip of seven days. What it shows is decided by src/ui/rail-model.js; this module only puts it in the
// page. It reads and writes nothing itself: a press of a row goes to the list's `openItem`, a press of a day to `openDay`.
//
//   const rail = createRail(document, { store, openItem, openDay, media });
//                        // `store`: tasks(), state(); `openItem(key, onClosed)`: the list's; `openDay(date)`: the calendar's week on that day; `media`
//                        // (optional): the MediaQueryList of `RAIL_QUERY`
//   rail.refresh()       draws (the list calls it at the end of each of its own draws)
//   rail.destroy()       ends the media listener; later calls and presses do nothing
//
// The DOM (styles/rail.css styles these classes). At creation: details.b-acc.rail-fold > summary goes right before `#list`, and `aside.rail` gets the summary's
// words as its `aria-label`, so the landmark and the block have one name. One element for the page's life, `div.rail-body`, is in the aside (wide) or in the block:
//   section.rcard > h3 (tabindex -1) > text + small ; ul.ups[aria-label] > li > button.up  |  p.rail-empty
//       button.up > span.up-date[aria-hidden] > span (the month) + span (the day) ; b (the title) ; small (when)
//   section.rcard > h3 > text + small ; div.mw > button.mwd(.today)[data-date][aria-label][aria-current=date] x 7 > small ; b ; span.dots > i.dot(.done)[aria-hidden]
//   p.rail-empty (tabindex -1)                                          (in place of the two sections: an unreadable list)
// Every text goes in by `textContent`, every user color only through `applyUserColor`, and no attribute holds a card key or an item id (`data-date` is a date).
//
// The block is closed at every load and its state is not stored; there is no `toggle` listener. At a change of `media` the body moves to the other host, and an
// element focused inside it is focused again, or the block's summary when the body went into the closed block.
//
// A draw happens at creation and at `refresh()`. It reads the clock once, compares the model and "unreadable" with the last complete draw's and touches nothing
// when they are equal. What it remembers is cleared before the page is touched and set only when the draw is complete, so a draw that failed half way is done again
// by the next one. A draw never throws: its error is thrown again from a timer. Rows are kept by key and moved only when out of order; a row whose key starts with
// `@` (an item without an id: its key is its place) and whose model changed is built anew. The seven day buttons are never rebuilt. When a draw removed the focused
// row, the focus goes to the events' heading; when the unreadable line replaced the boxes while the focus was in the body, to that line. A row moved by a draw
// keeps the focus. The same rule runs when the dialog a row opened has closed, except that with the body in the closed block (the width fell below the query
// while the dialog was open) the block's summary takes the focus.

import { localDate } from '../core/time.js';
import { applyUserColor } from '../theme/usercolor.js';
import { CALENDAR_WORDS } from './calendar/model.js';
import { setChildren } from './calendar/month.js';
import { WORDS } from './list-model.js';
import { RAIL_WORDS, railModel } from './rail-model.js';

/** From this width the body stands in the rail (styles/rail.css has the same query). */
export const RAIL_QUERY = '(min-width: 1200px)';

const typeError = (what) => new TypeError(`createRail: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (err) => setTimeout(() => { throw err; }, 0);

export function createRail(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function' || typeof doc.getElementById !== 'function' || typeof doc.querySelector !== 'function') {
    throw typeError('doc must be a document');
  }
  if (!isObj(options)) throw typeError('options must be an object');
  const { store, openItem, openDay } = options;
  if (!isObj(store) || typeof store.tasks !== 'function' || typeof store.state !== 'function') throw typeError('store must be a store');
  if (typeof openItem !== 'function') throw typeError('openItem must be a function');
  if (typeof openDay !== 'function') throw typeError('openDay must be a function');
  const media = options.media ?? doc.defaultView.matchMedia(RAIL_QUERY);
  if (!isObj(media) || typeof media.addEventListener !== 'function' || typeof media.removeEventListener !== 'function') throw typeError('media must be a MediaQueryList');
  const aside = doc.querySelector('aside.rail');
  if (aside === null) throw typeError('the page has no aside.rail');
  const list = doc.getElementById('list');
  if (list === null) throw typeError('the page has no #list');

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className !== undefined) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (className) => {
    const node = el('button', className);
    node.type = 'button';
    return node;
  };
  /** A box's heading: the words, then the note in `small`. */
  const heading = (words, note) => {
    const node = el('h3');
    node.append(`${words} `, el('small', undefined, note));
    return node;
  };

  // ---------- the structure ----------
  const fold = el('details', 'b-acc rail-fold');
  const summary = el('summary', undefined, RAIL_WORDS.summary);
  fold.append(summary);
  list.before(fold);
  aside.setAttribute('aria-label', RAIL_WORDS.summary);

  const body = el('div', 'rail-body');
  const eventsBox = el('section', 'rcard');
  const eventsHead = heading(RAIL_WORDS.events, RAIL_WORDS.eventsNote);
  eventsHead.setAttribute('tabindex', '-1');
  const ups = el('ul', 'ups');
  ups.setAttribute('aria-label', RAIL_WORDS.events);
  const noneLine = el('p', 'rail-empty', RAIL_WORDS.none);
  const weekBox = el('section', 'rcard');
  const strip = el('div', 'mw');
  weekBox.append(heading(RAIL_WORDS.week, RAIL_WORDS.weekNote), strip);
  const unreadableLine = el('p', 'rail-empty', WORDS.unreadableList);
  unreadableLine.setAttribute('tabindex', '-1');

  /** key -> { li, btn, month, day, title, when, signature }: the rows in the page. */
  const rows = new Map();
  /** A row's button -> its key. */
  const rowKeys = new WeakMap();
  let destroyed = false;
  let drawn = null; // what the last complete draw depended on, as one string
  let hosted = null; // the element the body is in

  // Monday to Sunday; the buttons are built once and only filled by the draws.
  const days = CALENDAR_WORDS.weekdays.map((name) => {
    const btn = button('mwd');
    const num = el('b');
    const dots = el('span', 'dots');
    const day = { btn, num, dots, date: null };
    btn.append(el('small', undefined, name.slice(0, 3)), num, dots);
    btn.addEventListener('click', () => {
      if (!destroyed && day.date !== null) openDay(day.date);
    });
    strip.append(btn);
    return day;
  });

  // ---------- the host ----------
  /** Put the body in the rail or in the block, by `media`; an element focused inside it keeps the focus (see the header). */
  function place() {
    if (destroyed) return;
    const wide = media.matches === true;
    const host = wide ? aside : fold;
    if (host === hosted) return;
    const active = doc.activeElement;
    const inside = active !== null && active !== undefined && body.contains(active);
    host.append(body);
    hosted = host;
    if (!inside) return;
    (!wide && fold.open !== true ? summary : active).focus({ preventScroll: true });
  }

  // ---------- the rows ----------
  function buildRow(key) {
    const li = el('li');
    const btn = button('up');
    const badge = el('span', 'up-date');
    badge.setAttribute('aria-hidden', 'true');
    const month = el('span');
    const day = el('span');
    badge.append(month, day);
    const title = el('b');
    const when = el('small');
    btn.append(badge, title, when);
    li.append(btn);
    rowKeys.set(btn, key);
    btn.addEventListener('click', () => openRow(key, btn));
    return { li, btn, month, day, title, when, signature: null };
  }

  function fillRow(entry, event) {
    entry.month.textContent = event.month;
    entry.day.textContent = String(event.day);
    entry.title.textContent = event.title;
    entry.when.textContent = event.when;
    applyUserColor(entry.btn, event.color);
  }

  /** The row's `li` for one event of the model: kept, updated or built. */
  function rowItem(event) {
    const signature = JSON.stringify(event);
    let entry = rows.get(event.key);
    if (entry !== undefined && entry.signature !== signature && event.key.startsWith('@')) {
      entry.li.remove();
      entry = undefined;
    }
    if (entry === undefined) {
      entry = buildRow(event.key);
      rows.set(event.key, entry);
    }
    if (entry.signature !== signature) {
      fillRow(entry, event);
      entry.signature = signature;
    }
    return entry.li;
  }

  /** The button of the row the focus goes back to for `{ el, key, signature }`, or null: an `@` key only the same button or a row with the same model. */
  function rowTarget(from) {
    const own = rows.get(from.key);
    if (own === undefined) return null;
    if (from.key.startsWith('@') && own.btn !== from.el && own.signature !== from.signature) return null;
    return own.btn;
  }

  /** `node` if it is in the page, else the unreadable line, else the events' heading. */
  const orHeading = (node) => {
    if (node !== null && node.isConnected === true) return node;
    return unreadableLine.isConnected === true ? unreadableLine : eventsHead;
  };

  function openRow(key, btn) {
    if (destroyed) return;
    const from = { el: btn, key, signature: rows.get(key)?.signature };
    openItem(key, () => {
      if (destroyed) return;
      // the width fell below the query while the dialog was open: the body is in the closed block, where neither a row nor a heading takes the focus
      if (hosted === fold && fold.open !== true) summary.focus();
      else orHeading(rowTarget(from)).focus();
    });
  }

  // ---------- the focus ----------
  function focusProbe() {
    const active = doc.activeElement;
    if (active === null || active === undefined || !body.contains(active)) return null;
    const key = rowKeys.get(active);
    return key === undefined ? { el: active } : { el: active, key, signature: rows.get(key)?.signature };
  }

  function restoreFocus(probe) {
    if (probe === null || (doc.activeElement === probe.el && probe.el.isConnected === true)) return;
    orHeading(probe.key === undefined ? probe.el : rowTarget(probe)).focus();
  }

  // ---------- the draw ----------
  function drawDay(day, model, { today, year }) {
    day.date = model.date;
    day.btn.className = model.today ? 'mwd today' : 'mwd';
    day.btn.setAttribute('data-date', model.date);
    day.btn.setAttribute('aria-label', CALENDAR_WORDS.dayName(model.date, model.count, { today, year }));
    if (model.today) day.btn.setAttribute('aria-current', 'date');
    else day.btn.removeAttribute('aria-current');
    day.num.textContent = String(Number(model.date.slice(8, 10)));
    day.dots.replaceChildren(...model.dots.map(({ color, finished }) => {
      const dot = el('i', finished ? 'dot done' : 'dot');
      dot.setAttribute('aria-hidden', 'true');
      applyUserColor(dot, color);
      return dot;
    }));
  }

  /** Put the model in the page; `null` is the unreadable list. */
  function render(model, today) {
    if (model === null) {
      setChildren(body, [unreadableLine]);
      return;
    }
    const items = model.events.map(rowItem);
    const used = new Set(model.events.map((event) => event.key));
    for (const [key, entry] of [...rows]) {
      if (used.has(key)) continue;
      entry.li.remove();
      rows.delete(key);
    }
    setChildren(ups, items);
    setChildren(eventsBox, [eventsHead, items.length > 0 ? ups : noneLine]);
    model.days.forEach((day, i) => drawDay(days[i], day, { today, year: model.year }));
    setChildren(body, [eventsBox, weekBox]);
  }

  function draw() {
    const now = Date.now();
    const today = localDate(now);
    const views = store.tasks().views;
    const unreadable = store.state().readOnly === 'unreadable' && views.length === 0;
    const model = unreadable ? null : railModel(views, { today, now });
    const signature = JSON.stringify([model, unreadable]);
    if (signature === drawn) return;
    drawn = null; // a draw that fails half way is done again by the next one
    const probe = focusProbe();
    render(model, today);
    drawn = signature;
    restoreFocus(probe);
  }

  function safeDraw() {
    try {
      draw();
    } catch (err) {
      throwLater(err);
    }
  }

  place();
  media.addEventListener('change', place);
  safeDraw();

  return Object.freeze({
    refresh() {
      if (!destroyed) safeDraw();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      media.removeEventListener('change', place);
    },
  });
}
