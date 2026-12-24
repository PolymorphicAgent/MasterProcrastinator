// src/ui/rail-model.js (v1.5.3, item 1; roadmap section 7): everything the rail and the block below 1200 px show that needs no DOM: the upcoming events and this
// week's seven days. Pure: it imports `time.js`, `schema.js`'s `isPastEvent`, `usercolor.js`' `isUserColor`, the calendar's `weekModel` and `list-model.js`'
// `cardKeys`, `compareDue`, `eventLabel` and `shownTitle`; it has no DOM, storage or clock of its own (the caller passes `today` and `now`), logs nothing and never
// writes. Every user string stays a string here: src/ui/rail.js puts it in the page with `textContent`. The list's search, type filter and sort don't reach it.
//
//   RAIL_WORDS                  every sentence of the rail (a day button's names are CALENDAR_WORDS')
//   railModel(views, { today, now })
//                               frozen { events, days, year }: `views` is the whole list (`listView`'s), `today` a date, `now` ms; `year` is today's.
//                               `events`: every event with a date that is not past (`isPastEvent`) and whose day is at most seven days after today (today and
//                               the seven days after it; no lower bound, so an event of an earlier day that still runs shows), in the list's due order
//                               (`compareDue`, ties in stored order), each frozen { key, title, when, month, day, color }: `key` from `cardKeys` over the whole
//                               list, `title` `shownTitle`, `when` `eventLabel`'s text plus ' • <location>' when there is one, `month` 'DEC', `day` a number,
//                               `color` the item's or null.
//                               `days`: this week, Monday to Sunday (`weekModel`'s), each frozen { date, today, count, dots }: `count` all of the day's items,
//                               `dots` the first four as frozen { color, finished }. RangeError when a day of the week leaves the range of dates.
//
// A caller's mistake is a TypeError that names the function and the argument, never a value.

import { isPastEvent } from '../core/schema.js';
import { MONTH_NAMES_SHORT, daysBetween, isDate, monthOf } from '../core/time.js';
import { isUserColor } from '../theme/usercolor.js';
import { weekModel } from './calendar/model.js';
import { cardKeys, compareDue, eventLabel, shownTitle } from './list-model.js';

/** The days after today whose events are still upcoming. */
const AHEAD = 7;
/** The dots of a day button, at most. */
const DOTS = 4;

const fail = (what) => new TypeError(`railModel: ${what}`);
const isObj = (v) => v !== null && typeof v === 'object';

export const RAIL_WORDS = Object.freeze({
  summary: 'Upcoming events & this week',
  events: 'Upcoming events',
  eventsNote: 'next 7 days',
  none: 'No events in the next 7 days.',
  week: 'This week',
  weekNote: 'press a day to open it',
});

function eventOf(view, key, today) {
  const { text } = eventLabel(view, today);
  const place = typeof view.location === 'string' ? view.location : ''; // not `location`: the navigation rule reads that as the page's
  return Object.freeze({
    key,
    title: shownTitle(view),
    when: place === '' ? text : `${text} • ${place}`,
    month: MONTH_NAMES_SHORT[monthOf(view.due).month - 1].toUpperCase(),
    day: Number(view.due.slice(8, 10)),
    color: isUserColor(view.color) ? view.color : null,
  });
}

const dayOf = (day) => Object.freeze({
  date: day.date,
  today: day.today,
  count: day.chips.length,
  dots: Object.freeze(day.chips.slice(0, DOTS).map(({ color, finished }) => Object.freeze({ color, finished }))),
});

export function railModel(views, options) {
  if (!Array.isArray(views)) throw fail('views must be an array');
  if (!isObj(options)) throw fail('options must be an object');
  const { today, now } = options;
  if (!isDate(today)) throw fail('today must be a date');
  if (typeof now !== 'number' || !Number.isFinite(now)) throw fail('now must be a finite number');
  if (!views.every(isObj)) throw fail('every view must be an object');

  const keys = cardKeys(views);
  const events = views
    .map((view, i) => ({ view, key: keys[i] }))
    .filter(({ view }) => view.kind === 'event' && isDate(view.due) && !isPastEvent(view, now) && daysBetween(today, view.due) <= AHEAD)
    .sort((a, b) => compareDue(a.view, b.view)) // stable: ties stay in stored order
    .map(({ view, key }) => eventOf(view, key, today));
  return Object.freeze({
    events: Object.freeze(events),
    days: Object.freeze(weekModel(views, { day: today, today, now }).days.map(dayOf)),
    year: monthOf(today).year,
  });
}
