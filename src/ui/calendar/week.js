// src/ui/calendar/week.js (v1.5.1, item 4; roadmap section 7): the week of the Calendar view, its seven days from Monday to Sunday, each with its items as rows.
// What it shows is decided by src/ui/calendar/model.js (`weekModel`); month.js owns `#calendar` and calls this module to draw the days. It has no store, clock,
// listener or focus code, and writes nothing.
//
//   const week = createWeek({ el, chipItems, setChildren });   // month.js' own helpers: `el(tag, className, text)`; `chipItems('week', chips, used)` gives the `li`s
//                                                              // of the rows, kept by key; `setChildren(parent, wanted)` moves only what is out of order
//   week.node                                                  the list of days (the same element for good)
//   week.draw(model, { today, year, used, highlight })         `model` is `weekModel`'s; `year` is today's (a day of another year says its year); `used` collects
//                                                              // the keys of the rows drawn; `highlight` (v1.5.3) is the date of the outlined day, or null
//   week.dayAt(date)                                           v1.5.3: { li, heading } of the day `date` of the last draw, or null
//
// The DOM (styles/calendar.css styles these classes):
//   ul.week[aria-labelledby=cal-title] > li.wday(.today .hl)[data-date] > h4[aria-label, tabindex -1] + (ul.agenda[aria-label] > li > button.wev(.ev .done .od) | p.wnone)
// The `h4` and the day's list both carry the day's full name (`dayName`), so a row reached by Tab is announced with its day; today's `li` has `aria-current="date"`;
// an empty day says `free`. There are no arrow keys and no picked day: every row is a button in Tab order (a day's heading is no Tab stop: `openWeek` of month.js
// focuses it). Days are kept by date, so a draw of the same week keeps
// all seven, and at a midnight inside it only today's mark moves. Every text goes in by `textContent`; no attribute holds a card key or an item id (`data-date` is a
// date).

import { CALENDAR_WORDS } from './model.js';

const typeError = (what) => new TypeError(`createWeek: ${what}`);

export function createWeek(options = {}) {
  if (options === null || typeof options !== 'object') throw typeError('options must be an object');
  const { el, chipItems, setChildren } = options;
  if (typeof el !== 'function') throw typeError('el must be a function');
  if (typeof chipItems !== 'function') throw typeError('chipItems must be a function');
  if (typeof setChildren !== 'function') throw typeError('setChildren must be a function');

  const node = el('ul', 'week');
  node.setAttribute('aria-labelledby', 'cal-title');
  /** date -> { li, heading, list, free }: the days of the drawn week. */
  let days = new Map();

  function buildDay(date) {
    const li = el('li');
    li.setAttribute('data-date', date);
    const heading = el('h4');
    heading.setAttribute('tabindex', '-1');
    return { li, heading, list: el('ul', 'agenda'), free: el('p', 'wnone', CALENDAR_WORDS.free) };
  }

  function drawDay(day, model, { today, year, used, highlight }) {
    const { li, heading, list, free } = day;
    li.className = ['wday', model.today && 'today', model.date === highlight && 'hl'].filter(Boolean).join(' ');
    if (model.today) li.setAttribute('aria-current', 'date');
    else li.removeAttribute('aria-current');
    heading.textContent = model.heading;
    const name = CALENDAR_WORDS.dayName(model.date, model.chips.length, { today, year });
    heading.setAttribute('aria-label', name);
    list.setAttribute('aria-label', name);
    const items = chipItems('week', model.chips, used);
    setChildren(list, items);
    setChildren(li, [heading, items.length > 0 ? list : free]);
  }

  return Object.freeze({
    node,
    draw(model, context) {
      const next = new Map();
      const lis = model.days.map((dayModel) => {
        const day = days.get(dayModel.date) ?? buildDay(dayModel.date);
        next.set(dayModel.date, day);
        drawDay(day, dayModel, context);
        return day.li;
      });
      setChildren(node, lis);
      days = next;
    },
    dayAt(date) {
      const day = days.get(date);
      return day === undefined ? null : Object.freeze({ li: day.li, heading: day.heading });
    },
  });
}
