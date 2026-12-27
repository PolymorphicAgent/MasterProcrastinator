// Unit tests of the new app's shell (v1.3.2, brief items 8 to 11): the counts of x / y and Active, the strip's texts, the date's timer, the theme
// mode and the shell's own checks, in Node with no browser. The functions that need a page run over small fake documents.
//
// `msToNextLocalMidnight` is switched between zones through `process.env.TZ` in a describe's before() hook (never in a describe body: node:test runs
// the bodies while it collects the tests) with a self-check that FAILS when the zone did not take effect, as time-dst.test.js does; UTC is checked only
// after another zone has passed. The file's tests stay sequential.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   - events counted in `tasks` (the fixture cases fail)
//   - completed items counted in `active`
//   - `msToNextLocalMidnight` as `86400000 - ms % 86400000` (the New York cases fail)
//   - a top-level `document.getElementById` in shell.js (the import case fails)
// v1.4.0 (item 13):
//   - `active` counted as "not completed" again, past events included (the over, dismissed and clock rows fail)
//   - `countsOf` without the `now` check (the TypeError row fails)
//   - `past` ignored in `countsOf` (the over, dismissed and clock rows fail)
//   - `#event-button`'s click never calling `onNewEvent` (the toolbar and shell rows fail)
// v1.4.3 (item 8; shown failing in a scratch copy, never committed):
//   - `#select-button`'s click calling `onSearch`, or `#search-button`'s calling `onSelect` (the v1.4.3 toolbar and shell rows fail)
//   - `onSearch` called without the button (the opener row fails)
//   - `setSearchShown` setting `hidden` the wrong way round (the show / hide rows fail)
//   - `setSelectPressed` leaving `aria-pressed` alone or writing it on every call (the pressed rows fail)
//   - `#select-button` or `#search-button` left out of `SHELL_IDS` (the missing-id rows fail)
// v1.5.0 (item 8; shown failing in a scratch copy, never committed): `onView` given the other view or called before a handler; `setView` leaving `aria-pressed`
// alone or writing on every call; `ready` not passing `onView` to the toolbar; `#view-calendar` left out of `SHELL_IDS`.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, mock, test } from 'node:test';
import { listView } from '../../src/core/schema.js';
import { REPO_ROOT } from '../helpers/paths.js';
import { THEME_MODES, applyThemeMode, colorSchemeOf } from '../../src/theme/forcedark.js';
import {
  countsOf, msToNextLocalMidnight, progressText, progressValueText, renderProgress, startToday,
} from '../../src/ui/progress.js';
import { createShell } from '../../src/ui/shell.js';
import { wireHeader } from '../../src/ui/header.js';
import { wireToolbar } from '../../src/ui/toolbar.js';

const HOUR = 3600000;
const T_1220 = new Date(2026, 11, 20, 10, 0).getTime(); // v2-classic-edited's events are all later (2026-12-22, 2026-12-23) or undated
const T_1224 = new Date(2026, 11, 24, 10, 0).getTime(); // both dated events of v2-classic-edited are over

function viewsOf(fixture) {
  const fx = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', `${fixture}.json`), 'utf8'));
  return listView(fx.local['hw.tasks']);
}

// ---- the counts --------------------------------------------------------------------------------------------------------------

describe('countsOf', () => {
  test('v2-classic-edited: 8 items, 4 tasks of which 2 completed, 4 events of which 1 completed', () => {
    // Changes on purpose in v1.4.0: `countsOf(views, now)`; the dismissed undated event is a past event, so it is out of Active at any `now`.
    assert.deepEqual(countsOf(viewsOf('v2-classic-edited'), T_1220), { items: 8, active: 5, tasks: 4, done: 2, percent: 50 });
  });

  test('v2-classic-edited four days later: the two dated events are over, so out of Active; x / y does not move', () => {
    assert.deepEqual(countsOf(viewsOf('v2-classic-edited'), T_1224), { items: 8, active: 3, tasks: 4, done: 2, percent: 50 });
    // the end of 2026-12-22 14:00 to 15:00 is the instant it is over: one ms earlier it is still Active
    const views = viewsOf('v2-classic-edited');
    const end = new Date(2026, 11, 22, 15, 0).getTime();
    assert.equal(countsOf(views, end - 1).active, 5);
    assert.equal(countsOf(views, end).active, 4);
  });

  test('v1-classic-events: an unknown or missing kind is a task, as the views give it', () => {
    const views = viewsOf('v1-classic-events');
    assert.equal(views.length, 7);
    // items: [null,true] [task,true] [event,true] [event,false] [note,true] [null,true] [null,false]: five tasks (four done), two events
    assert.deepEqual(countsOf(views, T_1220), { items: 7, active: 2, tasks: 5, done: 4, percent: 80 });
  });

  test('an empty list is all zero and the percent is 0', () => {
    assert.deepEqual(countsOf([], T_1220), { items: 0, active: 0, tasks: 0, done: 0, percent: 0 });
  });

  test('hand-made views: only kind task counts in x / y; a task is active unless completed, an event unless past', () => {
    const counts = countsOf([
      { kind: 'task', completed: true },
      { kind: 'task', completed: false },
      { kind: 'task', completed: false },
      { kind: 'event', completed: true },
      { kind: 'event', completed: false },
    ], T_1220);
    // the dismissed event is past (not active); the undated, undismissed one is active
    assert.deepEqual(counts, { items: 5, active: 3, tasks: 3, done: 1, percent: (1 / 3) * 100 });
    assert.ok(counts.percent > 33.33 && counts.percent < 33.34, 'not rounded');
  });

  test('an event completed in classic never counts in done', () => {
    assert.deepEqual(countsOf([{ kind: 'event', completed: true }], T_1220), { items: 1, active: 0, tasks: 0, done: 0, percent: 0 });
  });

  test('an event is out of Active when dismissed or over, in it otherwise; an undated one is never over; the end instant is over (>=)', () => {
    const at = (due, dueTime, endTime, completed = false) => ({ kind: 'event', completed, due, dueTime, endTime });
    const now = new Date(2026, 11, 19, 14, 0).getTime();
    const active = (view, t = now) => countsOf([view], t).active;
    assert.equal(active(at('2026-12-19', '10:00', '14:00')), 0, 'ends now: over');
    assert.equal(active(at('2026-12-19', '10:00', '14:01')), 1, 'ends in a minute');
    assert.equal(active(at('2026-12-19', '10:00', '14:01', true)), 0, 'dismissed before it is over');
    assert.equal(active(at('2026-12-18', '', '')), 0, 'a date only ends at its midnight');
    assert.equal(active(at('2026-12-19', '', '')), 1, 'today, a date only: not over until midnight');
    assert.equal(active(at('', '09:00', '10:00')), 1, 'undated: never over');
    assert.equal(active(at('2026-12-19', '23:00', '01:00')), 1, 'an overnight event');
    assert.equal(active(at('2026-12-19', '23:00', '01:00'), new Date(2026, 11, 20, 1, 0).getTime()), 0, 'over at 01:00 the next day');
  });

  test('an unknown kind is a task: it counts in x / y and leaves Active when completed, never as a past event', () => {
    const counts = countsOf([{ kind: 'task', completed: true, due: '2026-12-01' }, { kind: 'task', completed: false, due: '2020-01-01' }], T_1220);
    assert.deepEqual(counts, { items: 2, active: 1, tasks: 2, done: 1, percent: 50 });
  });

  test('a non-finite now is a TypeError naming the function and the argument', () => {
    for (const bad of [undefined, null, NaN, Infinity, '1', {}]) {
      assert.throws(() => countsOf([], bad), (e) => e instanceof TypeError && /countsOf/.test(e.message) && /now/.test(e.message));
    }
  });

  test('completed is true only for the boolean true', () => {
    const counts = countsOf([{ kind: 'task', completed: 'true' }, { kind: 'task', completed: 1 }, { kind: 'task' }], T_1220);
    assert.deepEqual(counts, { items: 3, active: 3, tasks: 3, done: 0, percent: 0 });
  });

  test('the result is frozen', () => {
    assert.ok(Object.isFrozen(countsOf([], T_1220)));
  });

  test('a non-array is a TypeError naming the function and the argument', () => {
    for (const bad of [undefined, null, {}, 'x', 3, new Set()]) {
      assert.throws(() => countsOf(bad, T_1220), (e) => e instanceof TypeError && /countsOf/.test(e.message) && /views/.test(e.message));
    }
  });
});

describe('the strip texts', () => {
  test('progressText and progressValueText', () => {
    assert.equal(progressText({ done: 2, tasks: 4 }), '2 / 4 done');
    assert.equal(progressText({ done: 0, tasks: 0 }), '0 / 0 done');
    assert.equal(progressValueText({ done: 2, tasks: 4 }), '2 of 4 tasks done');
    assert.equal(progressValueText({ done: 0, tasks: 0 }), '0 of 0 tasks done');
  });
});

// ---- fake pages --------------------------------------------------------------------------------------------------------------

/** An element with the few members the shell's modules use; every write is counted. */
function fakeElement() {
  const listeners = new Map();
  const el = {
    _text: '',
    writes: { text: 0, width: 0, attr: 0 },
    attrs: new Map(),
    style: {
      _width: '',
      get width() { return this._width; },
      set width(v) { el.writes.width += 1; this._width = v; },
    },
    get textContent() { return el._text; },
    set textContent(v) { el.writes.text += 1; el._text = v; },
    getAttribute: (n) => (el.attrs.has(n) ? el.attrs.get(n) : null),
    setAttribute: (n, v) => { el.writes.attr += 1; el.attrs.set(n, String(v)); },
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    removeEventListener: (type, fn) => { listeners.set(type, (listeners.get(type) ?? []).filter((x) => x !== fn)); },
    fire: (type, event = {}) => { for (const fn of listeners.get(type) ?? []) fn(event); },
    listenerCount: (type) => (listeners.get(type) ?? []).length,
  };
  return el;
}

const SHELL_IDS = [
  'new-button', 'event-button', 'theme-button', 'settings-button', 'top-progress-fill', 'progress-text', 'progress-bar', 'progress-fill', 'today', 'toolbar',
  'active-count', 'more-button', 'toasts', 'select-button', 'search-button', 'app', 'view-list', 'view-calendar', 'feedback-button', // v1.9.0
];

function fakeDoc(ids = SHELL_IDS) {
  const els = new Map(ids.map((id) => [id, fakeElement()]));
  const doc = fakeElement();
  doc.getElementById = (id) => els.get(id) ?? null;
  doc.els = els;
  doc.visibilityState = 'visible';
  return doc;
}

describe('renderProgress', () => {
  test('writes the text, both widths and the progressbar values; a second identical draw writes nothing', () => {
    const doc = fakeDoc();
    const counts = countsOf([{ kind: 'task', completed: true }, { kind: 'task', completed: false }, { kind: 'task', completed: false }], T_1220);
    renderProgress(doc, counts);
    assert.equal(doc.els.get('progress-text').textContent, '1 / 3 done');
    assert.equal(doc.els.get('progress-fill').style.width, `${counts.percent}%`);
    assert.equal(doc.els.get('top-progress-fill').style.width, `${counts.percent}%`);
    assert.equal(doc.els.get('progress-bar').getAttribute('aria-valuenow'), '33');
    assert.equal(doc.els.get('progress-bar').getAttribute('aria-valuetext'), '1 of 3 tasks done');
    const before = [...doc.els.values()].map((e) => JSON.stringify(e.writes));
    renderProgress(doc, counts);
    assert.deepEqual([...doc.els.values()].map((e) => JSON.stringify(e.writes)), before);
  });

  test('a page without an id and a bad counts argument are TypeErrors', () => {
    assert.throws(() => renderProgress(fakeDoc(['progress-text']), countsOf([], T_1220)), (e) => e instanceof TypeError && /progress-bar/.test(e.message));
    assert.throws(() => renderProgress(fakeDoc(), null), TypeError);
    assert.throws(() => renderProgress(fakeDoc(), { done: 'x', tasks: 1 }), TypeError);
  });
});

describe('startToday', () => {
  test('sets the date, sets it again a second after local midnight and re-arms; stop() clears the timer and the listener', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 23, 59, 0).getTime() });
    try {
      const doc = fakeDoc();
      const today = doc.els.get('today');
      const handle = startToday(doc);
      assert.equal(today.textContent, 'Fri, Dec 4');
      assert.equal(doc.listenerCount('visibilitychange'), 1);
      mock.timers.tick(60 * 1000); // 00:00:00
      assert.equal(today.textContent, 'Fri, Dec 4', 'the timer is for one second after midnight');
      mock.timers.tick(1000);
      assert.equal(today.textContent, 'Sat, Dec 5');
      mock.timers.tick(24 * HOUR);
      assert.equal(today.textContent, 'Sun, Dec 6', 'the timer re-armed itself');
      handle.stop();
      assert.equal(doc.listenerCount('visibilitychange'), 0);
      mock.timers.tick(48 * HOUR);
      assert.equal(today.textContent, 'Sun, Dec 6', 'stop() cleared the timer');
    } finally {
      mock.timers.reset();
    }
  });

  test('a visibilitychange to visible sets the date again; hidden does not', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 12, 0, 0).getTime() });
    try {
      const doc = fakeDoc();
      const today = doc.els.get('today');
      const handle = startToday(doc);
      mock.timers.setTime(new Date(2026, 11, 7, 12, 0, 0).getTime());
      doc.visibilityState = 'hidden';
      doc.fire('visibilitychange');
      assert.equal(today.textContent, 'Fri, Dec 4');
      doc.visibilityState = 'visible';
      doc.fire('visibilitychange');
      assert.equal(today.textContent, 'Mon, Dec 7');
      handle.stop();
    } finally {
      mock.timers.reset();
    }
  });

  test('a page without #today is a TypeError', () => {
    assert.throws(() => startToday(fakeDoc([])), (e) => e instanceof TypeError && /today/.test(e.message));
  });
});

// ---- the next local midnight, in zones ---------------------------------------------------------------------------------------

let nonUtcZonePassed = false;

function zoneHook(tz, checks) {
  return () => {
    process.env.TZ = tz;
    for (const [y, m, d, offset] of checks) {
      assert.equal(new Date(y, m, d, 12).getTimezoneOffset(), offset, `the zone ${tz} did not take effect (offset on ${y}-${m + 1}-${d})`);
    }
    if (tz === 'UTC') assert.equal(nonUtcZonePassed, true, 'UTC is checked only after another zone has passed its self-check');
    else nonUtcZonePassed = true;
  };
}

describe('msToNextLocalMidnight in America/New_York', () => {
  before(zoneHook('America/New_York', [[2026, 0, 15, 300], [2026, 6, 15, 240]]));

  test('a spring-forward day has 23 hours, a fall-back day 25', () => {
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 2, 8, 5)), 23 * HOUR, '2026-03-08 00:00 EST');
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 10, 1, 4)), 25 * HOUR, '2026-11-01 00:00 EDT');
  });

  test('inside those days it is the rest of the day', () => {
    // 2026-03-08 12:00 EDT (16:00Z): 12 hours to midnight; 2026-11-01 12:00 EST (17:00Z): 12 hours
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 2, 8, 16)), 12 * HOUR);
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 10, 1, 17)), 12 * HOUR);
    // 2026-11-01 01:30 EDT (05:30Z), the first of the two 01:30s: midnight EST is 05:00Z the next day, 23.5 hours later
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 10, 1, 5, 30)), 23.5 * HOUR);
  });

  test('half a second before midnight and an ordinary day', () => {
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 11, 5, 4, 59, 59, 500)), 500, '2026-12-04 23:59:59.500 EST');
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 11, 4, 5)), 24 * HOUR);
  });
});

describe('msToNextLocalMidnight in UTC', () => {
  before(zoneHook('UTC', [[2026, 0, 15, 0], [2026, 6, 15, 0]]));

  test('every day has 24 hours', () => {
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 2, 8)), 24 * HOUR);
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 10, 1, 12)), 12 * HOUR);
    assert.equal(msToNextLocalMidnight(Date.UTC(2026, 11, 4, 23, 59, 59, 500)), 500);
  });

  test('a non-finite argument is a TypeError', () => {
    for (const bad of [NaN, Infinity, undefined, '5']) assert.throws(() => msToNextLocalMidnight(bad), (e) => e instanceof TypeError && /msToNextLocalMidnight/.test(e.message));
  });
});

// ---- the theme mode ----------------------------------------------------------------------------------------------------------

function fakeThemePage({ meta = true } = {}) {
  const metaEl = { content: 'dark' };
  return {
    documentElement: { dataset: { theme: 'dark' } },
    querySelector: (sel) => (meta && sel === 'meta[name="color-scheme"]' ? metaEl : null),
    metaEl,
  };
}

describe('the theme mode', () => {
  test('THEME_MODES is frozen and colorSchemeOf maps the two modes', () => {
    assert.deepEqual([...THEME_MODES], ['dark', 'light']);
    assert.ok(Object.isFrozen(THEME_MODES));
    assert.equal(colorSchemeOf('dark'), 'dark');
    assert.equal(colorSchemeOf('light'), 'only light');
  });

  test('applyThemeMode sets data-theme and the meta for both modes and returns undefined', () => {
    const page = fakeThemePage();
    assert.equal(applyThemeMode(page, 'light'), undefined);
    assert.equal(page.documentElement.dataset.theme, 'light');
    assert.equal(page.metaEl.content, 'only light');
    applyThemeMode(page, 'dark');
    assert.equal(page.documentElement.dataset.theme, 'dark');
    assert.equal(page.metaEl.content, 'dark');
  });

  test('a mode outside the two and a page without the meta are TypeErrors, and nothing is changed', () => {
    for (const bad of ['Light', 'midnight', 'DARK', '', undefined, null, 1, {}]) {
      const page = fakeThemePage();
      assert.throws(() => applyThemeMode(page, bad), (e) => e instanceof TypeError && /applyThemeMode/.test(e.message));
      assert.throws(() => colorSchemeOf(bad), (e) => e instanceof TypeError && /colorSchemeOf/.test(e.message));
      assert.equal(page.documentElement.dataset.theme, 'dark');
      assert.equal(page.metaEl.content, 'dark');
    }
    const page = fakeThemePage({ meta: false });
    assert.throws(() => applyThemeMode(page, 'light'), (e) => e instanceof TypeError && /color-scheme/.test(e.message));
    assert.equal(page.documentElement.dataset.theme, 'dark', 'the root is untouched when the meta is missing');
  });

  test('a message never holds the value it was given', () => {
    assert.throws(() => applyThemeMode(fakeThemePage(), 'SECRET'), (e) => e instanceof TypeError && !e.message.includes('SECRET'));
  });
});

// ---- the header, the toolbar and the shell -----------------------------------------------------------------------------------

describe('wireHeader', () => {
  test('🌗 answers at once; New and settings only after setHandlers; a click with no handler does nothing', () => {
    const doc = fakeDoc();
    const calls = [];
    const header = wireHeader(doc, { onToggleTheme: () => calls.push('theme') });
    doc.els.get('theme-button').fire('click');
    doc.els.get('new-button').fire('click');
    doc.els.get('settings-button').fire('click');
    assert.deepEqual(calls, ['theme']);
    header.setHandlers({ onNew: (...args) => calls.push(['new', args.length]), onSettings: () => calls.push('settings') });
    doc.els.get('new-button').fire('click');
    doc.els.get('settings-button').fire('click');
    assert.deepEqual(calls, ['theme', ['new', 0], 'settings']);
    header.setHandlers({ onNew: undefined });
    doc.els.get('new-button').fire('click');
    doc.els.get('settings-button').fire('click');
    assert.deepEqual(calls, ['theme', ['new', 0], 'settings']);
    assert.ok(Object.isFrozen(header));
  });

  test('argument checks', () => {
    assert.throws(() => wireHeader(fakeDoc(), {}), (e) => e instanceof TypeError && /onToggleTheme/.test(e.message));
    assert.throws(() => wireHeader(fakeDoc([]), { onToggleTheme: () => {} }), TypeError);
    const header = wireHeader(fakeDoc(), { onToggleTheme: () => {} });
    assert.throws(() => header.setHandlers({ onNew: 'x' }), (e) => e instanceof TypeError && /onNew/.test(e.message));
  });
});

describe('wireToolbar', () => {
  test('render sets the Active count; the ⋯ button follows the menu-button keys', () => {
    const doc = fakeDoc();
    const toolbar = wireToolbar(doc);
    toolbar.render(countsOf([{ kind: 'task', completed: false }, { kind: 'event', completed: true }], T_1220));
    assert.equal(doc.els.get('active-count').textContent, '1');
    const more = doc.els.get('more-button');
    const calls = [];
    const key = (k) => {
      let prevented = false;
      more.fire('keydown', { key: k, preventDefault: () => { prevented = true; } });
      return prevented;
    };
    more.fire('click');
    assert.equal(key('ArrowDown'), false, 'with no handler nothing happens and the key is not taken');
    assert.deepEqual(calls, []);
    toolbar.setHandlers({ onMore: (anchor, opts) => calls.push([anchor === more, opts.focus]) });
    more.fire('click');
    assert.equal(key('ArrowDown'), true);
    assert.equal(key('ArrowUp'), true);
    assert.equal(key('Enter'), false);
    assert.equal(key('ArrowLeft'), false);
    assert.deepEqual(calls, [[true, 'first'], [true, 'first'], [true, 'last']]);
  });

  test('＋ Event is inert until setHandlers gives it onNewEvent, then calls it with no argument; undefined makes it inert again', () => {
    const doc = fakeDoc();
    const toolbar = wireToolbar(doc);
    const event = doc.els.get('event-button');
    const calls = [];
    event.fire('click');
    assert.deepEqual(calls, []);
    toolbar.setHandlers({ onNewEvent: (...args) => calls.push(args.length) });
    event.fire('click');
    assert.deepEqual(calls, [0]);
    assert.equal(event.listenerCount('click'), 1, 'one listener, wired once');
    toolbar.setHandlers({ onMore: () => {} });
    event.fire('click');
    assert.deepEqual(calls, [0], 'a setHandlers without onNewEvent clears it');
  });

  test('v1.4.3: ☑ Select and 🔍 Search are inert until setHandlers gives them onSelect and onSearch; onSearch gets the Search button (the search bar\'s opener)', () => {
    const doc = fakeDoc();
    const toolbar = wireToolbar(doc);
    const select = doc.els.get('select-button');
    const search = doc.els.get('search-button');
    const calls = [];
    select.fire('click');
    search.fire('click');
    assert.deepEqual(calls, [], 'no handler: nothing happens');
    toolbar.setHandlers({ onSelect: (...args) => calls.push(['select', args.length]), onSearch: (...args) => calls.push(['search', args.length, args[0] === search]) });
    select.fire('click');
    search.fire('click');
    assert.deepEqual(calls, [['select', 0], ['search', 1, true]]);
    assert.equal(select.listenerCount('click'), 1, 'wired once');
    assert.equal(search.listenerCount('click'), 1, 'wired once');
    toolbar.setHandlers({ onMore: () => {} });
    select.fire('click');
    search.fire('click');
    assert.equal(calls.length, 2, 'a setHandlers without them clears both');
  });

  test('v1.4.3: setSearchShown toggles the Search button\'s hidden and setSelectPressed Select\'s aria-pressed, each a write only when it changes', () => {
    const doc = fakeDoc();
    const toolbar = wireToolbar(doc);
    const select = doc.els.get('select-button');
    const search = doc.els.get('search-button');
    search.hidden = true; // the page's markup
    select.setAttribute('aria-pressed', 'false');
    const attrWrites = select.writes.attr;
    toolbar.setSearchShown(true);
    assert.equal(search.hidden, false);
    toolbar.setSearchShown(false);
    assert.equal(search.hidden, true);
    toolbar.setSelectPressed(false);
    assert.equal(select.writes.attr, attrWrites, 'the markup already says false: no write');
    toolbar.setSelectPressed(true);
    assert.equal(select.getAttribute('aria-pressed'), 'true');
    toolbar.setSelectPressed(true);
    assert.equal(select.writes.attr, attrWrites + 1, 'the same value again: no second write');
    toolbar.setSelectPressed(false);
    assert.equal(select.getAttribute('aria-pressed'), 'false');
    for (const bad of ['true', 1, null, undefined]) {
      assert.throws(() => toolbar.setSearchShown(bad), (e) => e instanceof TypeError && /setSearchShown/.test(e.message) && /on/.test(e.message));
      assert.throws(() => toolbar.setSelectPressed(bad), (e) => e instanceof TypeError && /setSelectPressed/.test(e.message) && /on/.test(e.message));
    }
  });

  test('argument checks', () => {
    const all = ['active-count', 'more-button', 'event-button', 'select-button', 'search-button', 'app', 'view-list', 'view-calendar'];
    assert.throws(() => wireToolbar(fakeDoc(all.filter((id) => id !== 'select-button'))), (e) => e instanceof TypeError && /#select-button/.test(e.message));
    assert.throws(() => wireToolbar(fakeDoc(all.filter((id) => id !== 'search-button'))), (e) => e instanceof TypeError && /#search-button/.test(e.message));
    assert.throws(() => wireToolbar(fakeDoc(['more-button', 'event-button'])), (e) => e instanceof TypeError && /active-count/.test(e.message));
    assert.throws(() => wireToolbar(fakeDoc(['active-count', 'event-button'])), (e) => e instanceof TypeError && /more-button/.test(e.message));
    assert.throws(() => wireToolbar(fakeDoc(['active-count', 'more-button'])), (e) => e instanceof TypeError && /event-button/.test(e.message));
    // v1.5.0: the switch and #app
    for (const id of ['app', 'view-list', 'view-calendar']) {
      assert.throws(() => wireToolbar(fakeDoc(all.filter((x) => x !== id))), (e) => e instanceof TypeError && e.message.includes(`#${id}`), id);
    }
    const toolbar = wireToolbar(fakeDoc());
    assert.throws(() => toolbar.setHandlers({ onSelect: 3 }), (e) => e instanceof TypeError && /onSelect/.test(e.message));
    assert.throws(() => toolbar.setHandlers({ onSearch: 'x' }), (e) => e instanceof TypeError && /onSearch/.test(e.message));
    assert.throws(() => toolbar.setHandlers({ onMore: 3 }), TypeError);
    assert.throws(() => toolbar.setHandlers({ onNewEvent: 3 }), (e) => e instanceof TypeError && /onNewEvent/.test(e.message));
    assert.throws(() => toolbar.render({}), TypeError);
  });
});

describe('the List | Calendar switch (v1.5.0, item 8)', () => {
  test('both buttons are inert until setHandlers gives onView, which gets the view of the button; a setHandlers without it clears it', () => {
    const doc = fakeDoc();
    const toolbar = wireToolbar(doc);
    const list = doc.els.get('view-list');
    const calendar = doc.els.get('view-calendar');
    const calls = [];
    list.fire('click');
    calendar.fire('click');
    assert.deepEqual(calls, []);
    toolbar.setHandlers({ onView: (...args) => calls.push(args) });
    calendar.fire('click');
    list.fire('click');
    assert.deepEqual(calls, [['calendar'], ['list']]);
    assert.equal(list.listenerCount('click'), 1, 'wired once');
    assert.equal(calendar.listenerCount('click'), 1, 'wired once');
    toolbar.setHandlers({});
    calendar.fire('click');
    assert.equal(calls.length, 2);
    assert.throws(() => toolbar.setHandlers({ onView: 'x' }), (e) => e instanceof TypeError && /onView/.test(e.message));
  });

  test('setView sets #app[data-view] and both aria-pressed, calls no handler, writes only what changes, and refuses anything else', () => {
    const doc = fakeDoc();
    const toolbar = wireToolbar(doc);
    const calls = [];
    toolbar.setHandlers({ onView: (v) => calls.push(v) });
    const app = doc.els.get('app');
    const list = doc.els.get('view-list');
    const calendar = doc.els.get('view-calendar');
    app.setAttribute('data-view', 'list'); // the page's markup
    list.setAttribute('aria-pressed', 'true');
    calendar.setAttribute('aria-pressed', 'false');
    const writes = () => [app, list, calendar].map((e) => e.writes.attr);
    const before = writes();
    toolbar.setView('list');
    assert.deepEqual(writes(), before, 'nothing changes, nothing is written');
    toolbar.setView('calendar');
    assert.deepEqual([app.getAttribute('data-view'), list.getAttribute('aria-pressed'), calendar.getAttribute('aria-pressed')], ['calendar', 'false', 'true']);
    toolbar.setView('list');
    assert.deepEqual([app.getAttribute('data-view'), list.getAttribute('aria-pressed'), calendar.getAttribute('aria-pressed')], ['list', 'true', 'false']);
    assert.deepEqual(calls, []);
    for (const bad of ['week', '', 'Calendar', undefined, null]) {
      assert.throws(() => toolbar.setView(bad), (e) => e instanceof TypeError && /^setView: view/.test(e.message), String(bad));
    }
    assert.equal(app.getAttribute('data-view'), 'list');
  });

  test('the shell: setView works before ready; the buttons answer from ready with onView, which ready checks', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 12).getTime() });
    try {
      const doc = fakeDoc();
      const calls = [];
      const shell = createShell(doc, { onToggleTheme: () => {} });
      const calendar = doc.els.get('view-calendar');
      calendar.fire('click');
      assert.deepEqual(calls, [], 'inert before ready');
      shell.setView('calendar');
      assert.equal(doc.els.get('app').getAttribute('data-view'), 'calendar');
      assert.throws(() => shell.ready({ onView: 'x' }), (e) => e instanceof TypeError && /onView/.test(e.message));
      shell.ready({ onView: (v) => calls.push(v) });
      calendar.fire('click');
      doc.els.get('view-list').fire('click');
      assert.deepEqual(calls, ['calendar', 'list']);
    } finally {
      mock.timers.reset();
    }
  });
});

describe('createShell', () => {
  test('names the first missing id, in the brief\'s order', () => {
    for (const [i, id] of SHELL_IDS.entries()) {
      const without = SHELL_IDS.filter((x) => x !== id);
      assert.throws(() => createShell(fakeDoc(without), { onToggleTheme: () => {} }), (e) => e instanceof TypeError && /^createShell: /.test(e.message) && e.message.includes(`#${id}`), `missing #${id} (${i}): createShell's own check, not wireToolbar's`);
    }
    assert.throws(() => createShell(fakeDoc([]), { onToggleTheme: () => {} }), (e) => e instanceof TypeError && e.message.includes('#new-button'));
  });

  test('render draws the counts; ready installs the handlers once; only 🌗 answers before it', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 12).getTime() });
    try {
      const doc = fakeDoc();
      const calls = [];
      const shell = createShell(doc, { onToggleTheme: () => calls.push('theme') });
      assert.ok(Object.isFrozen(shell));
      assert.equal(doc.els.get('today').textContent, 'Fri, Dec 4');
      shell.render(viewsOf('v2-classic-edited'), Date.now());
      assert.equal(doc.els.get('progress-text').textContent, '2 / 4 done');
      assert.equal(doc.els.get('active-count').textContent, '5');
      // the clock moves past both dated events: Active falls, x / y stays
      shell.render(viewsOf('v2-classic-edited'), T_1224);
      assert.equal(doc.els.get('progress-text').textContent, '2 / 4 done');
      assert.equal(doc.els.get('active-count').textContent, '3');
      for (const id of ['theme-button', 'new-button', 'event-button', 'settings-button', 'more-button']) doc.els.get(id).fire('click');
      assert.deepEqual(calls, ['theme']);
      shell.ready({
        onNew: () => calls.push('new'), onNewEvent: (...args) => calls.push(`event ${args.length}`), onSettings: () => calls.push('settings'),
        onMore: (a, o) => calls.push(`more ${o.focus}`),
      });
      for (const id of ['theme-button', 'new-button', 'event-button', 'settings-button', 'more-button']) doc.els.get(id).fire('click');
      assert.deepEqual(calls, ['theme', 'theme', 'new', 'event 0', 'settings', 'more first']);
      assert.throws(() => shell.ready({}), (e) => e instanceof TypeError && /ready/.test(e.message));
      assert.throws(() => shell.render('x', T_1220), TypeError);
      assert.throws(() => shell.render([]), (e) => e instanceof TypeError && /now/.test(e.message));
    } finally {
      mock.timers.reset();
    }
  });

  test('v1.4.3: ready also installs onSelect and onSearch (inert before it); setSearchShown and setSelectPressed work at any time', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 12).getTime() });
    try {
      const doc = fakeDoc();
      const calls = [];
      const shell = createShell(doc, { onToggleTheme: () => {} });
      const search = doc.els.get('search-button');
      const select = doc.els.get('select-button');
      search.hidden = true;
      select.setAttribute('aria-pressed', 'false');
      select.fire('click');
      search.fire('click');
      assert.deepEqual(calls, [], 'inert before ready');
      shell.setSearchShown(true);
      shell.setSelectPressed(true);
      assert.equal(search.hidden, false);
      assert.equal(select.getAttribute('aria-pressed'), 'true');
      shell.ready({ onSelect: () => calls.push('select'), onSearch: (button) => calls.push(button === search ? 'search' : 'wrong button') });
      select.fire('click');
      search.fire('click');
      assert.deepEqual(calls, ['select', 'search']);
      shell.setSelectPressed(false);
      shell.setSearchShown(false);
      assert.equal(select.getAttribute('aria-pressed'), 'false');
      assert.equal(search.hidden, true);
      assert.throws(() => shell.setSearchShown('yes'), (e) => e instanceof TypeError && /setSearchShown/.test(e.message));
      assert.throws(() => shell.setSelectPressed(undefined), (e) => e instanceof TypeError && /setSelectPressed/.test(e.message));
      assert.ok(Object.isFrozen(shell));
    } finally {
      mock.timers.reset();
    }
  });

  test('ready checks its handlers before it changes anything, and takes no argument at all', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 12).getTime() });
    try {
      const doc = fakeDoc();
      const shell = createShell(doc, { onToggleTheme: () => {} });
      assert.throws(() => shell.ready({ onNew: 'x' }), (e) => e instanceof TypeError && /onNew/.test(e.message));
      assert.throws(() => shell.ready({ onNewEvent: 'x' }), (e) => e instanceof TypeError && /onNewEvent/.test(e.message));
      assert.throws(() => shell.ready({ onSelect: 'x' }), (e) => e instanceof TypeError && /onSelect/.test(e.message));
      assert.throws(() => shell.ready({ onSearch: 3 }), (e) => e instanceof TypeError && /onSearch/.test(e.message));
      shell.ready(); // a failed call did not use the one call
    } finally {
      mock.timers.reset();
    }
  });

  test('onToggleTheme must be a function', () => {
    assert.throws(() => createShell(fakeDoc(), {}), (e) => e instanceof TypeError && /onToggleTheme/.test(e.message));
  });

  test('v1.9.0: the footer\'s Send feedback calls onFeedback from the start, with no argument, and does nothing without it', () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 11, 4, 12).getTime() });
    try {
      const doc = fakeDoc();
      const calls = [];
      createShell(doc, { onToggleTheme: () => {}, onFeedback: (...args) => calls.push(args.length) });
      const button = doc.els.get('feedback-button');
      button.fire('click', { detail: 1 });
      assert.deepEqual(calls, [0], 'before ready');
      const other = fakeDoc();
      createShell(other, { onToggleTheme: () => {} });
      assert.equal(other.els.get('feedback-button').listenerCount('click'), 0);
      assert.throws(() => createShell(fakeDoc(), { onToggleTheme: () => {}, onFeedback: 'x' }), (e) => e instanceof TypeError && /onFeedback/.test(e.message));
    } finally {
      mock.timers.reset();
    }
  });
});

describe('importing the shell modules touches no global', () => {
  test('no document or window exists, and each module imports with its named exports being functions', async () => {
    assert.equal(typeof document, 'undefined');
    assert.equal(typeof window, 'undefined');
    const expected = {
      'src/theme/forcedark.js': ['colorSchemeOf', 'applyThemeMode', 'isForcedDark', 'fdBg', 'fdFg', 'fdText'], // Changes on purpose in v1.6.1
      'src/ui/progress.js': ['countsOf', 'progressText', 'progressValueText', 'renderProgress', 'msToNextLocalMidnight', 'startToday'],
      'src/ui/header.js': ['wireHeader'],
      'src/ui/toolbar.js': ['wireToolbar'],
      'src/ui/shell.js': ['createShell'],
    };
    for (const [file, names] of Object.entries(expected)) {
      const mod = await import(`../../${file}`);
      for (const name of names) assert.equal(typeof mod[name], 'function', `${file} exports ${name}`);
    }
  });
});
