// src/ui/calendar/month.js (v1.5.0, item 5; v1.5.1, item 3; roadmap section 7): the one owner of the static `<section id="calendar">`: the Calendar view's head,
// the month grid, the week (its days are drawn by week.js), the notes, the chips, the focus rules, the draws and the subscriptions. What it shows is decided by
// src/ui/calendar/model.js; this module only puts it in the page. It draws only while shown, reads the clock once per draw and writes nothing itself: a press of
// Month or Week goes to the control, which stores it.
//
//   const month = createMonth(document, { store, openItem, control, media });   // `store`: tasks(), state(), on(); `openItem`: the list's `openItem(key,
//                                                                     // onClosed)`; `control`: the Month | Week setting (`createCalendarModeControl`): state(),
//                                                                     // change(mode); `media` (optional): the 640 px MediaQueryList (`NARROW_QUERY`)
//   month.show()      draws from now on, and at once          month.hide()    stops drawing (the places and the picked day stay)
//   month.refresh()   draws when shown (the page's clock)     month.destroy() ends every subscription and listener; later calls do nothing
//   month.state()     frozen { shown, following, month: { year, month } of the last month draw or null, picked: a date or null, mode: 'month' or 'week',
//                     week: the Monday of the last week draw or null }
//
// The DOM (styles/calendar.css styles these classes):
//   div.cal-head > h3.cal-title#cal-title (aria-live, tabindex -1) + div.seg[role=group] > button[aria-pressed] (Month, Week) + div.cal-nav > button (‹, Today, ›)
//   in Week, in place of the grid and the agenda: ul.week (week.js), then the notes
//   table.cal-grid[aria-labelledby] > thead > th.cal-dow[scope=col][aria-label] ; tbody > tr > td.cal-cell(.out .today .sel)[data-date] >
//       span.dn[aria-hidden] + span.vh (narrow: both inside button.day[aria-pressed]) + ul.chips > li > button.chip(.ev .done .od)
//   p.cal-empty                                                    (in place of the grid and the notes: unreadable, and no items)
//   div.day-agenda (narrow) > h4[aria-label] + (ul.agenda > li > button.wev(.ev .done .od) | p.wnone)
//   div.cal-note.overdue, div.cal-note.undated > span.cal-note-label + ul[aria-labelledby] > li > button.chip
// `.vh` is text for a screen reader only. A chip is [span ◷, aria-hidden, an event], span.ct (the time), span.ctt (the title), span.vh (the states); an agenda row
// is small ([span ◷], span the range), span.ctt, span.vh. Every text goes in by `textContent`, the color only through `applyUserColor`, and no attribute holds a
// card key or an item id (`tip` is the `title`; `data-date` is a date).
//
// The mode is read once, at creation (another tab's choice, an import or a restore show at the next load), so a page that opens in Week never builds the grid. The
// head's nodes are never rebuilt, so a press keeps its focus. A press of the other mode draws it and then calls `control.change`; a write that fails says so once
// per page and the mode stays. ‹ Today › step the shown mode: the month by `stepMonth`, the week by `stepWeek` (Today: follow this week).
//
// The month, the picked day and the chosen week (its Monday) are page state, never stored, and each mode keeps its own place over a switch of mode or view. With no
// chosen month the page follows today's; a month draw that finds the chosen month is today's goes back to following; whenever the shown month changes, the clock
// included, the picked day is dropped. The week follows the same way: with no chosen week the page shows this week and moves on when a new week begins (weeks start
// on Monday), a chosen week stays, and a week draw that finds it is this week goes back to following.
//
// A draw compares all it depends on (the model, narrow or not, unreadable or not) with what it drew last and touches nothing when they are equal: moving a focused
// element drops the focus, and a press on a chip that is put back into the page loses its click. Otherwise the chips are kept by place (`day`, `agenda`, `week`,
// `overdue`, `undated`) and key, updated only when their own model changed and moved only when out of order. A chip whose key starts with `@` (an item without an id: its key is
// its place) and whose model differs is another item's chip: it is replaced. When a draw moved or removed the focused element, the focus goes to the chip of the same
// place and key, else to a chip of that key (for an `@` key only one with the same model), else to the title; a day button by its date. The same rule runs when the
// dialog a chip opened has closed. A draw never throws: its error is thrown again from a timer, as the list's.

import { CALENDAR_MODES } from '../../core/schema.js';
import { localDate, monthOf, weekStart } from '../../core/time.js';
import { applyUserColor } from '../../theme/usercolor.js';
import { keepFlags } from '../list.js';
import { WORDS } from '../list-model.js';
import { MODE_NOT_SAVED } from '../sort.js';
import { createSaveAndTell } from '../view.js';
import { CALENDAR_WORDS, calendarModel, selectedDay, shownMonth, stepMonth, stepWeek, weekModel } from './model.js';
import { createWeek } from './week.js';

/** F3's phone width. */
export const NARROW_QUERY = '(max-width: 640px)';

const PLACES = Object.freeze(['day', 'agenda', 'week', 'overdue', 'undated']);

const typeError = (what) => new TypeError(`createMonth: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';
const throwLater = (err) => setTimeout(() => { throw err; }, 0);
const sameMonth = (a, b) => a.year === b.year && a.month === b.month;

export function createMonth(doc, options = {}) {
  if (!isObj(doc) || typeof doc.createElement !== 'function' || typeof doc.getElementById !== 'function') throw typeError('doc must be a document');
  if (!isObj(options)) throw typeError('options must be an object');
  const { store, openItem, control } = options;
  if (!isObj(store) || typeof store.tasks !== 'function' || typeof store.state !== 'function' || typeof store.on !== 'function') throw typeError('store must be a store');
  if (typeof openItem !== 'function') throw typeError('openItem must be a function');
  if (!isObj(control) || typeof control.state !== 'function' || typeof control.change !== 'function') throw typeError('control must have state and change');
  const media = options.media ?? doc.defaultView.matchMedia(NARROW_QUERY);
  if (!isObj(media) || typeof media.addEventListener !== 'function' || typeof media.removeEventListener !== 'function') throw typeError('media must be a MediaQueryList');
  const root = doc.getElementById('calendar');
  if (root === null) throw typeError('the page has no #calendar');

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className !== undefined) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (className, text) => {
    const node = el('button', className, text);
    node.type = 'button';
    return node;
  };

  // ---------- what the calendar holds ----------
  let shown = false;
  let destroyed = false;
  let mode = control.state().mode; // read once
  let chosen = null; // { year, month }, or null: following today's
  let picked = null; // a date
  let chosenWeek = null; // the chosen week's Monday, or null: following this week
  let drawnMonth = null;
  let drawnWeek = null; // the Monday of the last week draw
  let drawn = null; // what the last draw depended on, as one string
  /** place -> key -> { li, btn, signature }: the chips in the page. */
  const chips = Object.fromEntries(PLACES.map((place) => [place, new Map()]));
  /** date -> { td, dn, name, dayButton, list }: the cells of the drawn grid. */
  let cells = new Map();
  const rows = [];
  /** A chip's button -> { place, key }, a day's button -> { date }. */
  const meta = new WeakMap();

  // ---------- the structure ----------
  const head = el('div', 'cal-head');
  const title = el('h3', 'cal-title');
  title.id = 'cal-title';
  title.setAttribute('aria-live', 'polite');
  title.setAttribute('tabindex', '-1');
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', CALENDAR_WORDS.range);
  const modeButtons = Object.fromEntries(CALENDAR_MODES.map((value) => {
    const node = button(undefined, CALENDAR_WORDS[value]);
    node.addEventListener('click', () => choose(value));
    return [value, node];
  }));
  seg.append(...Object.values(modeButtons));
  const nav = el('div', 'cal-nav');
  const navButton = (text, delta) => {
    const node = button('ghost-btn small', text);
    node.addEventListener('click', () => navigate(delta));
    return node;
  };
  const prevButton = navButton('‹', -1);
  const nextButton = navButton('›', 1);
  nav.append(prevButton, navButton(CALENDAR_WORDS.today, 0), nextButton);
  head.append(title, seg, nav);

  /** The pressed button and the names of ‹ and ›, for the shown mode. */
  function showMode() {
    for (const value of CALENDAR_MODES) modeButtons[value].setAttribute('aria-pressed', String(value === mode));
    prevButton.setAttribute('aria-label', mode === 'week' ? CALENDAR_WORDS.prevWeek : CALENDAR_WORDS.prev);
    nextButton.setAttribute('aria-label', mode === 'week' ? CALENDAR_WORDS.nextWeek : CALENDAR_WORDS.next);
  }
  showMode();

  const table = el('table', 'cal-grid');
  table.setAttribute('aria-labelledby', title.id);
  const thead = el('thead');
  const headRow = el('tr');
  for (const name of CALENDAR_WORDS.weekdays) {
    const th = el('th', 'cal-dow', name.slice(0, 3));
    th.setAttribute('scope', 'col');
    th.setAttribute('aria-label', name);
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = el('tbody');
  tbody.addEventListener('click', onGridClick);
  table.append(thead, tbody);

  const unreadableLine = el('p', 'cal-empty', WORDS.unreadableList);

  const agenda = el('div', 'day-agenda');
  const agendaTitle = el('h4');
  const agendaList = el('ul', 'agenda');
  const freeLine = el('p', 'wnone', CALENDAR_WORDS.free);

  const note = (kind, id) => {
    const box = el('div', `cal-note ${kind}`);
    const label = el('span', 'cal-note-label');
    label.id = id;
    const list = el('ul');
    list.setAttribute('aria-labelledby', id);
    box.append(label, list);
    return { box, label, list };
  };
  const overdueNote = note('overdue', 'cal-overdue-label');
  const undatedNote = note('undated', 'cal-undated-label');

  root.replaceChildren(head);

  // ---------- the chips ----------

  /** Make `wanted` the children of `parent`, in order, moving only those out of order (a longest increasing run stays). */
  function setChildren(parent, wanted) {
    const keeping = new Set(wanted);
    for (const child of Array.from(parent.children)) if (!keeping.has(child)) child.remove();
    const at = new Map(Array.from(parent.children).map((child, i) => [child, i]));
    const stays = keepFlags(wanted.map((child) => at.get(child) ?? -1));
    let ref = null;
    for (let i = wanted.length - 1; i >= 0; i--) {
      if (!stays[i]) parent.insertBefore(wanted[i], ref);
      ref = wanted[i];
    }
  }

  function buildChip(place, key) {
    const li = el('li');
    const btn = button();
    meta.set(btn, { place, key });
    btn.addEventListener('click', () => openChip(place, key, btn));
    li.append(btn);
    return { li, btn, signature: null };
  }

  function mark() {
    const node = el('span', 'mark', '◷ ');
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  function fillChip(entry, chip, place) {
    const row = place === 'agenda' || place === 'week';
    const event = chip.kind === 'event';
    entry.btn.className = [row ? 'wev' : 'chip', event && 'ev', chip.finished && 'done', chip.overdue && 'od'].filter(Boolean).join(' ');
    entry.btn.title = chip.tip;
    applyUserColor(entry.btn, chip.color);
    const parts = [];
    if (row) {
      const small = el('small');
      if (event) small.append(mark());
      small.append(el('span', undefined, chip.range));
      parts.push(small);
    } else {
      if (event) parts.push(mark());
      if (chip.time !== '') parts.push(el('span', 'ct', `${chip.time} `));
    }
    parts.push(el('span', 'ctt', chip.title));
    if (chip.states.length > 0) parts.push(el('span', 'vh', `, ${chip.states.join(', ')}`));
    entry.btn.replaceChildren(...parts);
  }

  /** The `li`s of `list`'s chips at `place`, kept, updated or built; `used` collects the keys. */
  function chipItems(place, list, used) {
    return list.map((chip) => {
      const signature = JSON.stringify(chip);
      let entry = chips[place].get(chip.key);
      if (entry !== undefined && entry.signature !== signature && chip.key.startsWith('@')) {
        entry.li.remove();
        entry = undefined;
      }
      if (entry === undefined) {
        entry = buildChip(place, chip.key);
        chips[place].set(chip.key, entry);
      }
      if (entry.signature !== signature) {
        fillChip(entry, chip, place);
        entry.signature = signature;
      }
      used[place].add(chip.key);
      return entry.li;
    });
  }

  /** The chip the focus goes to in place of `{ el, place, key, signature }` (see the header), or null. */
  function chipTarget(from) {
    const own = chips[from.place].get(from.key);
    const byPlace = PLACES.map((place) => chips[place].get(from.key)).filter((e) => e !== undefined);
    if (from.key.startsWith('@')) {
      if (own !== undefined && own.btn === from.el) return own.btn;
      return byPlace.find((e) => e.signature === from.signature)?.btn ?? null;
    }
    return (own ?? byPlace[0])?.btn ?? null;
  }

  function openChip(place, key, btn) {
    if (destroyed) return;
    const from = { el: btn, place, key, signature: chips[place].get(key)?.signature };
    openItem(key, () => {
      if (destroyed || !shown) return;
      (chipTarget(from) ?? title).focus();
    });
  }

  const week = createWeek({ el, chipItems, setChildren });

  // ---------- the focus ----------

  function focusProbe() {
    const active = doc.activeElement;
    if (active === null || active === undefined || !root.contains(active)) return null;
    const info = meta.get(active);
    if (info === undefined) return { el: active };
    if (info.date !== undefined) return { el: active, date: info.date };
    return { el: active, place: info.place, key: info.key, signature: chips[info.place].get(info.key)?.signature };
  }

  function restoreFocus(probe) {
    if (probe === null || (doc.activeElement === probe.el && probe.el.isConnected === true)) return;
    let target = null;
    if (probe.key !== undefined) target = chipTarget(probe);
    else if (probe.date !== undefined) target = cells.get(probe.date)?.dayButton ?? null;
    else target = probe.el;
    (target !== null && target.isConnected === true ? target : title).focus();
  }

  // ---------- the draw ----------

  function buildCell(date) {
    const td = el('td');
    td.setAttribute('data-date', date);
    const dn = el('span', 'dn');
    dn.setAttribute('aria-hidden', 'true');
    const dayButton = button('day');
    meta.set(dayButton, { date });
    return { td, dn, name: el('span', 'vh'), dayButton, list: el('ul', 'chips') };
  }

  function drawCell(cell, day, { today, year, narrow, used }) {
    const { td, dn, name, dayButton, list } = cell;
    td.className = ['cal-cell', !day.inMonth && 'out', day.today && 'today', narrow && day.selected && 'sel'].filter(Boolean).join(' ');
    dn.textContent = String(day.day);
    name.textContent = CALENDAR_WORDS.dayName(day.date, day.chips.length, { today, year });
    const current = (node, on) => {
      if (on) node.setAttribute('aria-current', 'date');
      else node.removeAttribute('aria-current');
    };
    current(td, day.today && !narrow);
    current(dayButton, day.today && narrow);
    if (narrow) {
      dayButton.setAttribute('aria-pressed', String(day.selected));
      setChildren(dayButton, [dn, name]);
    }
    setChildren(list, chipItems('day', day.chips, used));
    const number = narrow ? [dayButton] : [dn, name];
    setChildren(td, day.chips.length > 0 ? [...number, list] : number);
  }

  function drawGrid(model, context) {
    const next = new Map();
    const trs = model.weeks.map((week, w) => {
      if (rows[w] === undefined) rows[w] = el('tr');
      const tds = week.map((day) => {
        const cell = cells.get(day.date) ?? buildCell(day.date);
        next.set(day.date, cell);
        drawCell(cell, day, context);
        return cell.td;
      });
      setChildren(rows[w], tds);
      return rows[w];
    });
    setChildren(tbody, trs);
    cells = next;
  }

  function drawAgenda(model, { today, year, used }) {
    const { date, title: heading, chips: list } = model.agenda;
    agendaTitle.textContent = heading;
    agendaTitle.setAttribute('aria-label', CALENDAR_WORDS.dayName(date, list.length, { today, year }));
    const items = chipItems('agenda', list, used);
    setChildren(agendaList, items);
    setChildren(agenda, [agendaTitle, items.length > 0 ? agendaList : freeLine]);
  }

  /** Put the model in the page. */
  function render(model, { today, year, narrow, unreadable, views }) {
    if (title.textContent !== model.title) title.textContent = model.title; // a live region: written only when it changes
    const used = Object.fromEntries(PLACES.map((place) => [place, new Set()]));
    const sections = [head];
    if (unreadable && views.length === 0) {
      sections.push(unreadableLine);
    } else {
      if (mode === 'week') {
        week.draw(model, { today, year, used });
        sections.push(week.node);
      } else {
        drawGrid(model, { today, year, narrow, used });
        sections.push(table);
        if (narrow) {
          drawAgenda(model, { today, year, used });
          sections.push(agenda);
        }
      }
      if (model.overdue.length > 0) {
        overdueNote.label.textContent = CALENDAR_WORDS.overdueNote(model.overdue.length);
        setChildren(overdueNote.list, chipItems('overdue', model.overdue, used));
        sections.push(overdueNote.box);
      }
      if (model.undated.length > 0) {
        undatedNote.label.textContent = CALENDAR_WORDS.undatedNote;
        setChildren(undatedNote.list, chipItems('undated', model.undated, used));
        sections.push(undatedNote.box);
      }
    }
    setChildren(root, sections);
    for (const place of PLACES) {
      for (const [key, entry] of [...chips[place]]) {
        if (used[place].has(key)) continue;
        entry.li.remove();
        chips[place].delete(key);
      }
    }
  }

  /** The shown mode's model, the year its day names leave out, and the views it was made from. The month's rules run only here, when the month is drawn. */
  function modelNow(today, now) {
    if (mode === 'week') {
      if (chosenWeek === weekStart(today)) chosenWeek = null;
      const day = chosenWeek ?? today;
      drawnWeek = weekStart(day);
      const views = store.tasks().views;
      return { model: weekModel(views, { day, today, now }), year: monthOf(today).year, views };
    }
    if (chosen !== null && sameMonth(chosen, monthOf(today))) chosen = null;
    const month = shownMonth(chosen, today);
    if (drawnMonth !== null && !sameMonth(drawnMonth, month)) picked = null;
    drawnMonth = month;
    const views = store.tasks().views;
    const model = calendarModel(views, { year: month.year, month: month.month, selected: selectedDay(picked, month, today), today, now });
    return { model, year: month.year, views };
  }

  function draw() {
    const now = Date.now();
    const today = localDate(now);
    const { model, year, views } = modelNow(today, now);
    const narrow = mode === 'month' && media.matches === true;
    const unreadable = store.state().readOnly === 'unreadable';
    const signature = JSON.stringify([model, narrow, unreadable]);
    if (signature === drawn) return;
    drawn = null; // a draw that fails half way is done again by the next one
    const probe = focusProbe();
    render(model, { today, year, narrow, unreadable, views });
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

  const update = () => {
    if (shown && !destroyed) safeDraw();
  };

  // ---------- the presses ----------

  /**
   * ‹ (-1), Today (0) and › (1) of the shown mode; today is read at the press. The month: each drops the picked day, and the step is from the month in the grid. The
   * week: the step is from the week in the page (`stepWeek`), and Today follows this week.
   */
  function navigate(delta) {
    if (destroyed || !shown) return;
    const today = localDate(Date.now());
    if (mode === 'week') {
      chosenWeek = delta === 0 ? null : stepWeek(drawnWeek, delta, today);
    } else {
      if (drawnMonth === null) return; // the month's guard only: a page that opened in Week has drawn no month
      chosen = delta === 0 ? null : stepMonth(drawnMonth, delta, today);
      picked = null;
    }
    safeDraw();
  }

  const save = createSaveAndTell(doc, control, MODE_NOT_SAVED);

  /** A press of Month or Week: the other one is drawn, then stored; the shown one does nothing. */
  function choose(next) {
    if (destroyed || !shown || next === mode) return;
    mode = next;
    showMode();
    safeDraw();
    save(next);
  }

  /** Narrow: a tap on a day's button, or anywhere else in its cell that isn't a chip, picks the day. */
  function onGridClick(event) {
    if (destroyed || !shown || media.matches !== true) return;
    if (event.target.closest('.chip') !== null) return;
    const td = event.target.closest('td');
    if (td === null) return;
    picked = td.getAttribute('data-date');
    safeDraw();
  }

  // ---------- the subscriptions ----------
  const offs = [
    store.on('change', (e) => {
      if (isObj(e) && e.what === 'tasks') update();
    }),
    store.on('state', update),
  ];
  media.addEventListener('change', update);

  return Object.freeze({
    show() {
      if (destroyed) return;
      shown = true;
      safeDraw();
    },
    hide() {
      if (destroyed) return;
      shown = false;
    },
    refresh: update,
    state() {
      return Object.freeze({ shown, following: chosen === null, month: drawnMonth, picked, mode, week: drawnWeek });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      shown = false;
      for (const off of offs) off();
      media.removeEventListener('change', update);
    },
  });
}
