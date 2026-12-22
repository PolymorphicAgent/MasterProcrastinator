// tests/unit/core-fixtures.test.js (v1.2.1, item 18): the v2 fixtures (tests/fixtures/v2-*.json) are what the brief says they are, and v2's schema
// reads every item of them. Every file parses with `parseJSON` and has a description; each seedable one (the `{ description, local }`
// format of tests/helpers/seed.js) has a seal that matches its list, holds no inline data and no `files` (classic loads it and writes
// nothing, item 19: tests/e2e/classic/v2-fixtures.spec.js); every object item of every fixture is shown without a throw and
// with only valid values, and a title patch changes only the title; the named checks of item 18 per fixture; and the two permutation
// files (a Haiku chore) hold exactly the rows of item 18's tables, written out below from the brief, not read from the files.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import {
  ITEM_FIELDS, holdsInlineData, inlineIconOf, isInlineAttachment, isObj, isPastEvent, itemView, parseJSON, patchItem, patchSettings, patchTiles,
  readVerdict, settingsView, tilesView,
} from '../../src/core/schema.js';
import { recognizeFile } from '../../src/core/io.js';
import { sealOf } from '../helpers/seal.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const T0 = 1797152400000;

/** The ten files (seven from v1.2.1, `v2-export-v2.json` from v1.2.5, `v2-events.json` from v1.4.0, `v2-task-dates.json` from v1.4.1): a new `v2-*.json` or a missing one fails the first test below. */
const V2_FILES = [
  'v2-classic-edited.json', 'v2-classic11-export.json', 'v2-events.json', 'v2-export-v2.json', 'v2-future-values.json', 'v2-future.json', 'v2-perm-items.json',
  'v2-perm-settings.json', 'v2-task-dates.json', 'v2-themes.json',
];
/** The ones `seed()` takes: `{ description, local }`, no `files`. */
const SEEDABLE = ['v2-classic-edited.json', 'v2-events.json', 'v2-future-values.json', 'v2-future.json', 'v2-perm-items.json', 'v2-task-dates.json', 'v2-themes.json'];

/** The unknown field of t_td_today_1400 (v2-task-dates.json): hostile data a view never shows and every write keeps (FX11-8). */
const HOSTILE_X_FUTURE = Object.freeze({
  keep: [1, 2, 3],
  nested: { a: null },
  html: '<img src=x onerror="window.__xfuture=1">',
  script: '</script><script>window.__xfuture=1</script>',
  '<b>key</b>': '<svg onload="window.__xfuture=1">',
  bidi: '\u202etxet\u2066',
  toString: 'not a function',
  hasOwnProperty: { a: 1 },
  valueOf: [0],
});
const text = (file) => fs.readFileSync(new URL(file, FIXTURES), 'utf8');
const load = (file) => parseJSON(text(file));
const plain = (v) => JSON.parse(JSON.stringify(v));
const byId = (list, id) => {
  const found = list.find((t) => isObj(t) && t.id === id);
  assert.ok(found, `no item ${id}`);
  return found;
};

/** The object items of a fixture: `local['hw.tasks']` when an array, plus the top-level `tasks` when an array. */
function itemsOf(data) {
  const out = [];
  if (isObj(data.local) && Array.isArray(data.local['hw.tasks'])) out.push(...data.local['hw.tasks']);
  if (Array.isArray(data.tasks)) out.push(...data.tasks);
  return out.filter(isObj);
}

/** `raw` with its title set to 'x', as a copy that keeps the key order of the raw and appends a new key. */
function withTitle(raw) {
  const out = {};
  for (const k of Object.keys(raw)) out[k] = raw[k];
  out.title = 'x';
  return out;
}

describe('the v2 fixtures', () => {
  test('the folder holds exactly the ten files of the briefs', () => {
    const found = fs.readdirSync(FIXTURES).filter((f) => /^v2-.*\.json$/.test(f)).sort();
    assert.deepEqual(found, [...V2_FILES].sort());
  });

  test('every file parses with parseJSON and has a description', () => {
    for (const file of V2_FILES) {
      const data = load(file);
      assert.ok(isObj(data), file);
      assert.equal(typeof data.description, 'string', `${file}: description`);
      assert.ok(data.description.length > 40, `${file}: a description that says something`);
    }
  });

  test('the seedable files are the ones with a `local`, and each holds the keys seed() and classic need', () => {
    const withLocal = V2_FILES.filter((f) => isObj(load(f).local)).sort();
    assert.deepEqual(withLocal, [...SEEDABLE].sort());
    for (const file of SEEDABLE) {
      const { local } = load(file);
      assert.equal(local.noFirstVisit, 'true', `${file}: noFirstVisit`);
      assert.deepEqual(local.lastLoadedVersion, { major: 1, minor: 1, ver: 1.1 }, `${file}: lastLoadedVersion`);
      assert.ok(Array.isArray(local['hw.tasks']), `${file}: hw.tasks is an array`);
    }
  });

  test('each seedable file\'s hw.tasksSeal is the seal of the string seed() stores for hw.tasks (JSON.stringify of the list)', () => {
    for (const file of SEEDABLE) {
      const { local } = load(file);
      assert.equal(local['hw.tasksSeal'], sealOf(JSON.stringify(local['hw.tasks'])), file);
      assert.match(local['hw.tasksSeal'], /^\d+:[0-9a-f]{8}$/, file);
    }
  });

  test('each seedable file holds no inline data and no files, so classic loads it and writes nothing', () => {
    for (const file of SEEDABLE) {
      const data = load(file);
      assert.equal(Object.hasOwn(data, 'files'), false, `${file}: no files`);
      assert.doesNotMatch(text(file), /"(?:dataURL|iconDataURL)"|data:[a-z]+\//, `${file}: no data URL anywhere`);
      for (const raw of itemsOf(data)) assert.equal(holdsInlineData(raw), false, `${file}: ${raw.id} holds no inline data`);
    }
  });

  test('every object item of every fixture (the exports\' tasks too): itemView does not throw and every shown field is valid; a title patch changes only the title', () => {
    let items = 0;
    for (const file of V2_FILES) {
      for (const raw of itemsOf(load(file))) {
        const label = `${file}: ${raw.id}`;
        const view = itemView(raw, 0);
        assert.ok(view, label);
        for (const name of Object.keys(ITEM_FIELDS)) {
          if (name === 'attachments') continue;
          const rule = ITEM_FIELDS[name];
          const shown = view[name];
          const isDefault = JSON.stringify(shown) === JSON.stringify(rule.default);
          assert.ok(rule.valid(shown) || isDefault, `${label}: shown ${name} ${JSON.stringify(shown)} is valid or the default`);
        }
        for (const a of view.attachments) {
          assert.equal(typeof a.name, 'string', `${label}: attachment name`);
          assert.equal(typeof a.type, 'string', `${label}: attachment type`);
          if (!a.inline) assert.ok(typeof a.id === 'string' && a.id !== '', `${label}: a shown reference has a non-empty string id`);
        }
        assert.equal(JSON.stringify(patchItem(raw, { title: 'x' })), JSON.stringify(withTitle(raw)), `${label}: a title patch changes only the title`);
        items++;
      }
    }
    // Changes on purpose in v1.2.5: the eighth file adds its six tasks. Changes on purpose in v1.4.0: the ninth file adds its 17 items.
    // Changes on purpose in v1.4.1: the tenth file adds its 20 items.
    assert.equal(items, 148 + 8 + 1 + 2 + 3 + 7 + 6 + 17 + 20, 'the items of the ten files: perm 148, edited 8, themes 1, future 2, future-values 3, classic11 export 7, v2-export-v2 6, events 17, task-dates 20');
  });
});

describe('v2-events.json: events around 2026-12-19 10:00 local (v1.4.0, item 5)', () => {
  const data = load('v2-events.json');
  const list = data.local['hw.tasks'];
  const NOW = new Date(2026, 11, 19, 10, 0).getTime(); // the matrix's clock, local
  const views = list.map((raw) => itemView(raw, 0));
  const past = (id) => isPastEvent(itemView(byId(list, id), 0), NOW);

  test('17 items, all t_ev_ ids, hw.schema 2, a top-level t0 within a day of the local clock, sealed, no files and no inline data', () => {
    assert.equal(list.length, 17);
    assert.ok(list.every((t) => /^t_ev_[a-z0-9_]+$/.test(t.id)));
    assert.equal(data.local['hw.schema'], '2');
    assert.ok(Number.isSafeInteger(data.t0) && Math.abs(data.t0 - NOW) <= 14 * 3600000, 't0 is the matrix clock as ms');
    assert.equal(Object.hasOwn(data, 'files'), false);
    assert.equal(data.local['hw.tasksSeal'], sealOf(JSON.stringify(list)));
    assert.equal(new Set(list.map((t) => t.id)).size, 17);
  });

  test('the kinds: ten plain events, the hostile one and the 300-character one, two notes of an unknown kind, three tasks', () => {
    const kinds = Object.fromEntries(['event', 'note', undefined].map((k) => [String(k), list.filter((t) => t.kind === k).map((t) => t.id)]));
    assert.equal(kinds.event.length, 12);
    assert.deepEqual(kinds.note, ['t_ev_note_active', 't_ev_note_done']);
    assert.deepEqual(kinds.undefined, ['t_ev_task_dated', 't_ev_task_undated', 't_ev_task_done']);
    for (const v of views) assert.equal(v.kind, list.find((t) => t.id === v.id).kind === 'event' ? 'event' : 'task', v.id);
    assert.deepEqual(views.filter((v) => v.unknown.length > 0).map((v) => [v.id, [...v.unknown]]), [['t_ev_note_active', ['kind']], ['t_ev_note_done', ['kind']]], 'every field is valid but the notes\' kind');
  });

  test('which events are past at the clock: dismissed or over, and the undated, overnight, future and unknown-kind ones are not', () => {
    const pastIds = list.filter((t) => past(t.id)).map((t) => t.id);
    assert.deepEqual(pastIds.sort(), ['t_ev_dismissed_over', 't_ev_dismissed_upcoming', 't_ev_end_only', 't_ev_over']);
    assert.equal(byId(list, 't_ev_dismissed_upcoming').completed, true);
    assert.equal(typeof byId(list, 't_ev_dismissed_upcoming').completedAt, 'number');
    assert.equal(byId(list, 't_ev_dismissed_over').completed, true);
    const undated = itemView(byId(list, 't_ev_undated'), 0);
    assert.equal(undated.undated, true);
    assert.equal(undated.dueTime, '09:30');
    assert.notEqual(undated.location, '');
  });

  test('the rows of the brief: the timed event, the overnight event, the end-only event, the start-only one with reminders', () => {
    const timed = byId(list, 't_ev_timed_today');
    assert.deepEqual([timed.due, timed.dueTime, timed.endTime, timed.location === ''], ['2026-12-19', '14:00', '16:00', false]);
    const night = byId(list, 't_ev_overnight');
    assert.deepEqual([night.due, night.dueTime, night.endTime], ['2026-12-19', '22:00', '01:00']);
    const endOnly = byId(list, 't_ev_end_only');
    assert.deepEqual([endOnly.dueTime, endOnly.endTime], [undefined, '09:00']);
    assert.deepEqual([byId(list, 't_ev_start_only').due, byId(list, 't_ev_start_only').reminders.length], ['2026-12-23', 2]);
    assert.equal(byId(list, 't_ev_2027').due, '2027-01-05');
    assert.equal(byId(list, 't_ev_over').completed, false);
  });

  test('the hostile event, the long location and the unknown field', () => {
    const h = byId(list, 't_ev_hostile');
    assert.match(h.title, /^<img src=x onerror="window\.__pwned=1">$/);
    assert.ok(h.location.includes('<b>Room</b>') && h.location.includes('\u202e'));
    assert.deepEqual(h.x_future, { keep: [1, 2, 3], nested: { a: null } });
    assert.equal(byId(list, 't_ev_long_location').location.length, 300);
    assert.doesNotMatch(text('v2-events.json'), /\u202e/, 'the file holds the character as an escape, never raw');
  });

  test('the kind: \'note\' items (one completed) are tasks to a view, and the tasks include a dated, an undated and a completed one', () => {
    assert.equal(byId(list, 't_ev_note_done').completed, true);
    assert.equal(byId(list, 't_ev_note_active').completed, false);
    assert.deepEqual(['t_ev_task_dated', 't_ev_task_undated', 't_ev_task_done'].map((id) => [byId(list, id).due === '', byId(list, id).completed]), [[false, false], [true, false], [false, true]]);
  });
});

describe('v2-task-dates.json: task dates and reminders around 2026-12-19 10:00 local (v1.4.1, item 2)', () => {
  const data = load('v2-task-dates.json');
  const list = data.local['hw.tasks'];
  const NOW = new Date(2026, 11, 19, 10, 0).getTime(); // the matrix's clock, local
  const view = (id) => itemView(byId(list, id), 0);

  test('20 items, all t_td_ ids and unique titles, hw.schema 2, a top-level t0 within a day of the local clock, sealed, no files and no inline data', () => {
    assert.equal(list.length, 20);
    assert.ok(list.every((t) => /^t_td_[a-z0-9_]+$/.test(t.id)));
    assert.equal(new Set(list.map((t) => t.id)).size, 20);
    assert.equal(new Set(list.map((t) => t.title)).size, 20, 'a unique title per item');
    assert.equal(data.local['hw.schema'], '2');
    assert.ok(Number.isSafeInteger(data.t0) && Math.abs(data.t0 - NOW) <= 14 * 3600000, 't0 is the matrix clock as ms');
    assert.equal(Object.hasOwn(data, 'files'), false);
    assert.equal(data.local['hw.tasksSeal'], sealOf(JSON.stringify(list)));
  });

  test('every createdAt and completedAt (and updatedAt) is 12:00:00.000Z, so its calendar date is the same from UTC-11 to UTC+11', () => {
    let stamps = 0;
    for (const t of list) {
      for (const name of ['createdAt', 'completedAt', 'updatedAt']) {
        if (typeof t[name] !== 'number') continue;
        assert.equal(new Date(t[name]).toISOString().slice(11), '12:00:00.000Z', `${t.id}: ${name}`);
        stamps++;
      }
    }
    assert.ok(stamps >= 20, 'the stamps were found');
  });

  test('the dated rows: today at 14:00, 08:30 and untimed, tomorrow 23:59, 3 days overdue, and three on 2026-12-22 stored untimed, 07:15, 18:00', () => {
    const row = (id) => { const t = byId(list, id); return [t.due, t.dueTime]; };
    assert.deepEqual(row('t_td_today_1400'), ['2026-12-19', '14:00']);
    assert.deepEqual(row('t_td_today_0830'), ['2026-12-19', '08:30']);
    assert.deepEqual(row('t_td_today_untimed'), ['2026-12-19', undefined]);
    assert.deepEqual(row('t_td_tomorrow_2359'), ['2026-12-20', '23:59']);
    assert.deepEqual(row('t_td_overdue_3d'), ['2026-12-16', '17:00']);
    assert.deepEqual(list.filter((t) => t.due === '2026-12-22').map((t) => t.dueTime), [undefined, '07:15', '18:00'], 'stored in this order');
    assert.deepEqual(row('t_td_undated_time'), ['', '09:30']);
    assert.equal(view('t_td_undated_time').due, '', 'a task with no date: its time is kept, never shown');
    assert.deepEqual(byId(list, 't_td_undated_time').reminders, [60]);
    assert.deepEqual(row('t_td_bad_time'), ['2026-12-21', '9:30']);
    assert.deepEqual(view('t_td_bad_time').unknown, ['dueTime'], 'the invalid time is listed as unknown and shown as none');
    assert.equal(view('t_td_bad_time').dueTime, '');
    assert.deepEqual(byId(list, 't_td_today_1400').x_future, HOSTILE_X_FUTURE);
  });

  test('FX11-8: x_future of t_td_today_1400 is hostile data (markup, a markup-like key, bidi, method-named keys), kept as data: an item view never shows it, and the file holds the bidi characters as escapes', () => {
    const x = byId(list, 't_td_today_1400').x_future;
    assert.equal(Object.keys(x).length, 9);
    assert.ok(x.html.includes('onerror=') && x.script.includes('</script>') && x['<b>key</b>'].includes('<svg'), 'markup in values and in a key');
    assert.ok(x.bidi.includes('\u202e') && x.bidi.includes('\u2066'));
    assert.deepEqual([typeof x.toString, typeof x.hasOwnProperty, Array.isArray(x.valueOf)], ['string', 'object', true], 'keys named like Object methods are own data');
    assert.equal(JSON.stringify(JSON.parse(JSON.stringify(x))), JSON.stringify(x), 'a JSON round trip is byte for byte');
    assert.equal(JSON.stringify(view('t_td_today_1400')).includes('xfuture'), false, 'the view shows none of it');
    assert.doesNotMatch(text('v2-task-dates.json'), /[\u202e\u2066]/, 'the file holds the characters as escapes, never raw');
  });

  test('the completed rows: completedAt 2026-12-02, none, and 2025-11-30; the created rows: none, and 2025-10-05; the others 2026-11-28', () => {
    const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
    assert.equal(ymd(byId(list, 't_td_done_dec2').completedAt), '2026-12-02');
    assert.equal(byId(list, 't_td_done_nostamp').completed, true);
    assert.equal(byId(list, 't_td_done_nostamp').completedAt, null);
    assert.equal(ymd(byId(list, 't_td_done_2025').completedAt), '2025-11-30');
    assert.equal(Object.hasOwn(byId(list, 't_td_no_created'), 'createdAt'), false);
    assert.equal(ymd(byId(list, 't_td_created_2025').createdAt), '2025-10-05');
    assert.equal(ymd(byId(list, 't_td_today_1400').createdAt), '2026-11-28');
    assert.deepEqual(list.filter((t) => t.completed === true).map((t) => t.id), ['t_td_done_dec2', 't_td_done_nostamp', 't_td_done_2025', 't_td_done_bell']);
  });

  test('the reminder rows: [1440, 60, 60] is shown [60, 1440] and listed unknown; [0]; four lead times; a completed task\'s; an event\'s', () => {
    const unsorted = view('t_td_rem_unsorted');
    assert.deepEqual(byId(list, 't_td_rem_unsorted').reminders, [1440, 60, 60]);
    assert.deepEqual([...unsorted.reminders], [60, 1440]);
    assert.deepEqual([...unsorted.unknown], ['reminders']);
    assert.equal(unsorted.due, '2026-12-24');
    const zero = view('t_td_rem_zero');
    assert.deepEqual([[...zero.reminders], zero.dueTime, zero.due, [...zero.unknown]], [[0], '09:00', '2026-12-24', []]);
    assert.deepEqual([...view('t_td_rem_four').reminders], [5, 60, 1440, 2880]);
    assert.equal(byId(list, 't_td_rem_four').due, '2026-12-25');
    assert.deepEqual([byId(list, 't_td_done_bell').completed, [...view('t_td_done_bell').reminders]], [true, [60]]);
    const ev = view('t_td_event_bell');
    assert.deepEqual([ev.kind, ev.due, ev.dueTime, [...ev.reminders]], ['event', '2026-12-23', '18:00', [60]]);
    assert.deepEqual([...view('t_td_today_1400').reminders], [60, 1440]);
    assert.deepEqual(list.filter((t) => t.kind !== undefined).map((t) => t.id), ['t_td_event_bell'], 'one event, the rest are tasks');
  });

  test('every item holds only valid values but the three the rows above name (the invalid time, the invalid list)', () => {
    const odd = list.map((t) => [t.id, [...itemView(t, 0).unknown]]).filter(([, u]) => u.length > 0);
    assert.deepEqual(odd, [['t_td_bad_time', ['dueTime']], ['t_td_rem_unsorted', ['reminders']]]);
  });
});

describe('v2-classic-edited.json: v2 items after classic edits', () => {
  const data = load('v2-classic-edited.json');
  const list = data.local['hw.tasks'];
  const view = (id) => itemView(byId(list, id));

  test('an event whose date classic cleared is an undated event, with its time, place and reminders shown', () => {
    const v = view('t_ce_undated_event');
    assert.equal(byId(list, 't_ce_undated_event').due, '');
    assert.deepEqual([v.kind, v.undated, v.due, v.dueTime, v.endTime, v.location], ['event', true, '', '09:30', '10:30', 'Room 101']);
    assert.deepEqual(v.reminders, [60, 1440]);
    assert.deepEqual(v.unknown, []);
  });

  test('a completed event with an empty date is undated and completed, with its completedAt, and is not clearable (an event)', () => {
    const v = view('t_ce_done_event_undated');
    assert.deepEqual([v.kind, v.undated, v.completed, v.completedAt, v.clearable], ['event', true, true, T0 - 86400000, false]);
  });

  test('a task completed by classic 1.0 shows completed with no completedAt ("date unknown") and its stale updatedAt as stored', () => {
    const raw = byId(list, 't_ce_done_by_10');
    assert.equal(Object.hasOwn(raw, 'completedAt'), false);
    const v = view('t_ce_done_by_10');
    assert.deepEqual([v.completed, v.completedAt, v.updatedAt, v.clearable], [true, null, raw.updatedAt, true]);
    assert.ok(raw.updatedAt < T0 - 86400000, 'the stamp is older than the completion would be');
  });

  test('a task un-completed by classic 1.0 keeps its leftover completedAt in storage and shows none (it is meaningful only when completed)', () => {
    const raw = byId(list, 't_ce_undone_by_10');
    assert.equal(typeof raw.completedAt, 'number');
    const v = view('t_ce_undone_by_10');
    assert.deepEqual([v.completed, v.completedAt, v.updatedAt], [false, null, raw.updatedAt]);
    assert.equal(patchItem(raw, { title: 'x' }).completedAt, raw.completedAt, 'a patch of another field leaves the leftover as it is');
  });

  test('a task retitled by 1.0 shows its title and its stale updatedAt as stored (v2 never re-stamps on read)', () => {
    const raw = byId(list, 't_ce_title_by_10');
    const v = view('t_ce_title_by_10');
    assert.deepEqual([v.title, v.updatedAt], ['Retitled by classic 1.0', raw.updatedAt]);
    assert.equal(raw.updatedAt, T0 - 3 * 86400000);
  });

  test('a dismissed event that classic 1.1 un-completed shows open, with completedAt null and its fresh updatedAt', () => {
    const raw = byId(list, 't_ce_undismissed_event');
    const v = view('t_ce_undismissed_event');
    assert.deepEqual([raw.completedAt, v.completed, v.completedAt, v.updatedAt, v.undated], [null, false, null, T0 - 60000, false]);
  });

  test('the items with every v2 field show every one, with their attachments as { id, name, type } and nothing unknown', () => {
    for (const id of ['t_ce_full_task', 't_ce_full_event']) {
      const raw = byId(list, id);
      for (const name of ['kind', 'due', 'dueTime', 'reminders', 'importedFrom', 'completedAt', 'updatedAt', 'createdAt', 'location', 'endTime']) {
        assert.ok(Object.hasOwn(raw, name) || (id === 't_ce_full_task' && name === 'endTime'), `${id} has ${name}`);
      }
      const v = itemView(raw);
      assert.deepEqual(v.unknown, [], id);
      for (const a of raw.attachments) assert.deepEqual(Object.keys(a), ['id', 'name', 'type']);
      assert.deepEqual(v.attachments.map((a) => a.id), raw.attachments.map((a) => a.id));
      assert.ok(v.attachments.every((a) => a.fileId === true));
    }
  });

  test('mp.settings and mp.tiles hold valid values, and hw.schema is "2"', () => {
    const settings = readVerdict('mp.settings', JSON.stringify(data.local['mp.settings']));
    assert.equal(settings.state, 'ok');
    const v = settingsView(settings.value);
    assert.deepEqual(v.unknown, []);
    assert.deepEqual(plain(v.particles), { on: true, count: 3000, max: 9000 });
    assert.deepEqual([v.view, v.calendarMode, v.sort, v.filterType, v.showCreated, v.toolbarSearch, v.includeAttachments], ['calendar', 'week', 'dueAsc', 'events', true, true, false]);
    const tiles = tilesView(readVerdict('mp.tiles', JSON.stringify(data.local['mp.tiles'])).value);
    assert.deepEqual(plain(tiles), { colors: ['#6d28d9', '#10b981', '#f59e0b'], icons: ['f_ceicon01'], unknown: [] });
    assert.equal(data.local['hw.schema'], '2');
  });
});

describe('v2-themes.json: custom themes with v2 fields', () => {
  const { local } = load('v2-themes.json');
  const themes = local['hw.mp_custom_themes_v1'];

  test('three themes in classic\'s shape: one classic-only, one with shadow and a v2 object (the active one), one with an unknown top-level field and extra vars', () => {
    assert.equal(readVerdict('hw.mp_custom_themes_v1', JSON.stringify(themes)).state, 'ok');
    assert.equal(themes.length, 3);
    for (const t of themes) {
      assert.deepEqual(['id', 'name', 'description', 'vars', 'particles'].filter((k) => !Object.hasOwn(t, k)), [], t.id);
      assert.equal(typeof t.vars, 'object');
    }
    const [classicOnly, withV2, withUnknown] = themes;
    assert.deepEqual(Object.keys(classicOnly).filter((k) => ['shadow', 'v2'].includes(k)), []);
    assert.equal(typeof withV2.shadow, 'string');
    assert.ok(isObj(withV2.v2));
    assert.ok(isObj(withUnknown.futureTopLevel));
    assert.ok(Object.keys(withUnknown.vars).some((k) => !Object.hasOwn(classicOnly.vars, k)), 'extra vars');
    assert.equal(new Set(themes.map((t) => t.id)).size, 3);
  });

  test('hw.mp_active_theme_v1 is the second theme\'s id, and mp.settings holds lastLightTheme and lastDarkTheme (themes of the file)', () => {
    assert.equal(local['hw.mp_active_theme_v1'], themes[1].id);
    const v = settingsView(local['mp.settings']);
    assert.deepEqual(v.unknown, []);
    assert.equal(themes.some((t) => t.id === v.lastLightTheme), true);
    assert.equal(themes.some((t) => t.id === v.lastDarkTheme), true);
  });
});

describe('v2-future.json: future data', () => {
  const { local } = load('v2-future.json');
  const list = local['hw.tasks'];
  const KNOWN = new Set(Object.keys(ITEM_FIELDS));

  test('items and an attachment carry unknown fields, and a title patch keeps every one (and every other field) byte for byte', () => {
    let unknownFields = 0;
    for (const raw of list) {
      const out = patchItem(raw, { title: 'x' });
      for (const k of Object.keys(raw)) {
        if (!KNOWN.has(k)) { unknownFields++; assert.equal(JSON.stringify(out[k]), JSON.stringify(raw[k]), `${raw.id}.${k}`); }
      }
      assert.deepEqual(Object.keys(out), Object.keys(raw));
    }
    assert.ok(unknownFields >= 5, `${unknownFields} unknown item fields`);
    const att = byId(list, 't_fu_2').attachments[0];
    assert.ok(Object.keys(att).some((k) => !['id', 'name', 'type'].includes(k)), 'an unknown attachment field');
    assert.equal(JSON.stringify(patchItem(byId(list, 't_fu_2'), { title: 'x' }).attachments), JSON.stringify(byId(list, 't_fu_2').attachments), 'untouched attachments stay whole');
  });

  test('mp.settings: unknown fields (and one inside particles) survive patchSettings, a showCreated patch and a particles merge', () => {
    const raw = local['mp.settings'];
    assert.ok(Object.hasOwn(raw, 'futureSetting') && Object.hasOwn(raw.particles, 'futureParticle'));
    const a = patchSettings(raw, { showCreated: false });
    assert.deepEqual(plain(a.futureSetting), { a: 1 });
    assert.equal(a.particles.futureParticle, 'z');
    assert.equal(a.showCreated, false);
    const b = patchSettings(raw, { particles: { count: 2500 } });
    assert.deepEqual(plain(b.particles), { on: true, count: 2500, max: 8000, futureParticle: 'z' });
    assert.deepEqual(settingsView(raw).unknown, [], 'unknown fields are not "unknown values"');
  });

  test('mp.tiles: the unknown field survives patchTiles', () => {
    const raw = local['mp.tiles'];
    const view = tilesView(raw);
    const out = patchTiles(raw, { colors: [...view.colors, '#10b981'] });
    assert.deepEqual(plain(out.futureTiles), [1, 2]);
    assert.deepEqual(out.icons, ['f_fufile01']);
    assert.deepEqual(out.colors, ['#6d28d9', '#10b981']);
  });

  test('a theme has an unknown field, two unknown mp.* keys are stored, and hw.schema is "3"', () => {
    assert.ok(Object.hasOwn(local['hw.mp_custom_themes_v1'][0], 'futureThemeField'));
    const known = ['mp.settings', 'mp.tiles', 'mp.classic', 'mp.pendingDeletes', 'mp.protectedFiles'];
    const unknownKeys = Object.keys(local).filter((k) => k.startsWith('mp.') && !known.includes(k));
    assert.deepEqual(unknownKeys.sort(), ['mp.anotherFutureKey', 'mp.futureKey']);
    assert.equal(local['hw.schema'], '3');
  });
});

describe('v2-future-values.json: future values in known fields', () => {
  const { local } = load('v2-future-values.json');
  const list = local['hw.tasks'];

  test('a note shows as a task, lists "kind" as unknown, is never clearable, and a title patch keeps "kind":"note" (one open, one completed)', () => {
    for (const [id, completed] of [['t_fv_note_open', false], ['t_fv_note_done', true]]) {
      const raw = byId(list, id);
      assert.equal(raw.kind, 'note');
      assert.equal(raw.completed, completed);
      const v = itemView(raw);
      assert.deepEqual([v.kind, v.unknown, v.clearable, v.completed], ['task', ['kind'], false, completed], id);
      assert.match(JSON.stringify(patchItem(raw, { title: 'x' })), /"kind":"note"/, id);
    }
  });

  test('the settings show view, calendarMode, sort and filterType as defaults, list them as unknown (sorted), and keep them through a showCreated patch', () => {
    const raw = local['mp.settings'];
    assert.deepEqual([raw.view, raw.calendarMode, raw.sort, raw.filterType], ['agenda', 'year', 'priority', 'notes']);
    const v = settingsView(raw);
    assert.deepEqual([v.view, v.calendarMode, v.sort, v.filterType], ['list', 'month', 'manual', 'all']);
    assert.deepEqual(v.unknown, ['calendarMode', 'filterType', 'sort', 'view']);
    assert.deepEqual([v.showCreated, v.defaultColor, v.toolbarSearch, v.includeAttachments], [true, '#10b981', true, true], 'the valid fields are shown as stored');
    assert.deepEqual(plain(v.particles), { on: false, count: 1000, max: 5000 });
    const out = patchSettings(raw, { showCreated: false });
    assert.deepEqual([out.view, out.calendarMode, out.sort, out.filterType, out.showCreated], ['agenda', 'year', 'priority', 'notes', false]);
    assert.deepEqual(Object.keys(out), Object.keys(raw), 'the same keys in the same order');
  });
});

describe('v2-classic11-export.json: a classic 1.1 export of v2 data', () => {
  const data = load('v2-classic11-export.json');
  const edited = load('v2-classic-edited.json').local['hw.tasks'];

  test('it is the export format and not seedable', () => {
    assert.equal(data.version, 1);
    assert.equal(typeof data.exportedAt, 'string');
    assert.ok(Array.isArray(data.tasks));
    assert.equal(Object.hasOwn(data, 'local'), false);
    assert.equal(SEEDABLE.includes('v2-classic11-export.json'), false);
  });

  test('its items carry every v2 field, including an event with an empty due', () => {
    const fields = new Set(data.tasks.flatMap((t) => Object.keys(t)));
    for (const name of ['kind', 'dueTime', 'endTime', 'location', 'reminders', 'importedFrom', 'completedAt', 'createdAt', 'updatedAt']) assert.ok(fields.has(name), name);
    const event = data.tasks.find((t) => t.kind === 'event' && t.due === '');
    assert.ok(event, 'an event with an empty due');
    assert.equal(itemView(event).undated, true);
  });

  test('read as stored data with itemView (never as an import: classic\'s import stores a string iconDataURL under a new id and replaces iconId): a bare f_ iconId beside an iconDataURL has no inline icon, and the item holds inline data from its inline attachment only', () => {
    const raw = byId(data.tasks, 't_ex_icon_both');
    assert.equal(raw.iconId, 'f_exicon01');
    assert.match(raw.iconDataURL, /^data:image\/png;base64,/);
    assert.deepEqual([raw.iconName, raw.iconType], ['dot.png', 'image/png']);
    assert.deepEqual(Array.from(Buffer.from(raw.iconDataURL.split(',')[1], 'base64').subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG: a 1x1 image');
    const v = itemView(raw);
    assert.equal(inlineIconOf(raw), '');
    assert.equal(v.inlineIcon, '');
    assert.equal(v.holdsInline, true);
    assert.equal(holdsInlineData({ ...raw, attachments: raw.attachments.filter((a) => !isInlineAttachment(a)) }), false, 'without the inline attachment the item holds none');
    const inline = raw.attachments.filter((a) => isInlineAttachment(a));
    const stored = raw.attachments.filter((a) => a.id && !a.dataURL);
    assert.equal(inline.length, 1);
    assert.equal(stored.length, 1);
    assert.deepEqual(v.attachments.map((a) => Boolean(a.inline)), [true, false]);
  });

  test('for Merge and Replace: an unknown item field, an unknown attachment field, an item with no updatedAt', () => {
    const known = new Set([...Object.keys(ITEM_FIELDS), 'iconDataURL', 'iconName', 'iconType']);
    assert.ok(data.tasks.some((t) => Object.keys(t).some((k) => !known.has(k))), 'an unknown item field');
    assert.ok(data.tasks.some((t) => (t.attachments ?? []).some((a) => isObj(a) && Object.keys(a).some((k) => !['id', 'name', 'type', 'dataURL'].includes(k)))), 'an unknown attachment field');
    assert.ok(data.tasks.some((t) => !Object.hasOwn(t, 'updatedAt')), 'an item with no updatedAt');
  });

  test('three items share ids with v2-classic-edited.json, with an updatedAt older than, newer than and equal to theirs (the description names each pair)', () => {
    const shared = data.tasks.filter((t) => edited.some((e) => isObj(e) && e.id === t.id));
    assert.deepEqual(shared.map((t) => t.id).sort(), ['t_ce_full_event', 't_ce_full_task', 't_ce_title_by_10']);
    const order = (id) => Math.sign(byId(data.tasks, id).updatedAt - byId(edited, id).updatedAt);
    assert.equal(order('t_ce_full_task'), -1, 'pair 1: older');
    assert.equal(order('t_ce_full_event'), 1, 'pair 2: newer');
    assert.equal(order('t_ce_title_by_10'), 0, 'pair 3: equal');
    for (const id of ['t_ce_full_task', 't_ce_full_event', 't_ce_title_by_10']) assert.ok(data.description.includes(id), `the description names ${id}`);
    assert.notEqual(byId(data.tasks, 't_ce_title_by_10').title, byId(edited, 't_ce_title_by_10').title, 'the equal pair still differs in content');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The permutation files (item 18): the tables of the brief, written out here.

const ABSENT = Symbol('absent');
const BASE = () => ({ id: '', title: '', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1797152400000 });
const STAMPS = [ABSENT, null, 1797152400000, '1797152400000', -1, true, [], {}];

const ITEM_TABLE = [
  ['kind', [ABSENT, null, 'task', 'event', 'note', '', 1, true, [], {}]],
  ['title', [ABSENT, null, 'Plain title', '', 1, true, [], {}]],
  ['description', [ABSENT, null, 'Some *text*', '', 1, true, [], {}]],
  ['color', [ABSENT, null, '#6d28d9', '#ABC', 'red', '#6d28d9ff', '', 1, true, [], {}]],
  ['iconId', [ABSENT, null, 'f_permicon1', '', 'b_pre2_1', 'F_ABC', 1, true, [], {}]],
  ['attachments', [ABSENT, null, [], [{ id: 'f_permatt1', name: 'a.txt', type: 'text/plain' }], [{ id: 'f_permatt2' }], [{ id: 'b_pre2_1', name: 'b', type: 'x' }], [null, 1, 'x'], [{ name: 'n', type: 't' }], '', 1, true, {}]],
  ['due', [ABSENT, null, '2026-12-20', '', '2026-02-30', '2026-2-3', '20261220', 1, true, [], {}]],
  ['dueTime', [ABSENT, null, '09:30', '', '24:00', '9:30', 930, true, [], {}]],
  ['endTime', [ABSENT, null, '17:45', '', '23:60', 1, true, [], {}]],
  ['location', [ABSENT, null, 'Room 101', '', 1, true, [], {}]],
  ['reminders', [ABSENT, null, [], [60, 1440], [1440, 60, 60], [-5, 1.5, '10', null, 30], '', 1, true, {}]],
  ['importedFrom', [ABSENT, null, 't_orig1', '', 1, true, [], {}]],
  ['completed', [ABSENT, null, true, false, 'true', 1, 0, [], {}]],
  ['completedAt', STAMPS],
  ['createdAt', STAMPS],
  ['updatedAt', STAMPS],
];

const SETTINGS_TABLE = [
  ['mp.settings', 'view', ['list', 'calendar', 'agenda', '', null, 1, true, [], {}]],
  ['mp.settings', 'calendarMode', ['month', 'week', 'year', null, 1]],
  ['mp.settings', 'showCreated', [true, false, 'true', 1, 0, null]],
  ['mp.settings', 'toolbarSearch', [true, false, 'true', 1, 0, null]],
  ['mp.settings', 'includeAttachments', [true, false, 'true', 1, 0, null]],
  ['mp.settings', 'defaultColor', ['#6d28d9', '#abc', 'red', '', null, 1]],
  ['mp.settings', 'defaultIconId', ['f_permicon1', 'b_pre2_1', '', null, 1]],
  ['mp.settings', 'particles', [{ on: true, count: 3000, max: 9000 }, { on: 'yes' }, { count: -5 }, { count: 2000000 }, { count: 1.5 }, { max: 0 }, { max: 2000000, count: 1500000 }, { count: 20000 }, { count: 900, max: 400 }, null, 1, [], 'x']],
  ['mp.settings', 'lastLightTheme', ['softlight', 'custom_1_abc', '', 'a'.repeat(201), null, 1]],
  ['mp.settings', 'lastDarkTheme', ['softlight', 'custom_1_abc', '', 'a'.repeat(201), null, 1]],
  ['mp.settings', 'sort', ['manual', 'dueAsc', 'dueDesc', 'title', 'priority', '', null, 1]],
  ['mp.settings', 'filterType', ['all', 'tasks', 'events', 'notes', null, 1]],
];
const TILES_TABLE = [
  { colors: ['#6d28d9', '#ABC'], icons: ['f_permicon1'] },
  { colors: 'red' },
  { colors: ['red', '#6d28d9', '#6d28d9'] },
  { icons: ['b_pre2_1', 'f_ok1', 1] },
  { icons: null },
  {},
  { colors: [], icons: [], future: 1 },
];

/** The items the table gives, in order: one per (field, value), the base with that field set (or deleted for ABSENT). */
function expectedItems() {
  const out = [];
  for (const [field, values] of ITEM_TABLE) {
    values.forEach((value, i) => {
      const item = BASE();
      item.id = `t_perm_${field}_${i + 1}`;
      item.title = `perm ${field} ${i + 1}`;
      if (value === ABSENT) delete item[field];
      else item[field] = value;
      out.push(item);
    });
  }
  return out;
}

function expectedCases() {
  const out = [];
  for (const [key, field, values] of SETTINGS_TABLE) values.forEach((value, i) => out.push({ key, name: `${field}:${i + 1}`, value: { [field]: value } }));
  TILES_TABLE.forEach((value, i) => out.push({ key: 'mp.tiles', name: `tiles:${i + 1}`, value }));
  return out;
}

describe('the permutation files hold exactly the rows of item 18\'s tables', () => {
  test('v2-perm-items.json: one item per (field, value), in order, with the base and one field set, ids unique, and the counts of the table', () => {
    const { local } = load('v2-perm-items.json');
    const items = local['hw.tasks'];
    const expected = expectedItems();
    assert.equal(expected.length, 148, 'the table\'s own count');
    assert.equal(items.length, expected.length);
    assert.equal(new Set(items.map((t) => t.id)).size, items.length, 'ids are unique');
    const counts = {};
    for (const t of items) { const f = /^t_perm_(.+)_\d+$/.exec(t.id)?.[1]; counts[f] = (counts[f] ?? 0) + 1; }
    assert.deepEqual(counts, Object.fromEntries(ITEM_TABLE.map(([f, v]) => [f, v.length])));
    items.forEach((t, i) => assert.equal(JSON.stringify(t), JSON.stringify(expected[i]), `row ${i + 1} (${expected[i].id})`));
  });

  test('v2-perm-settings.json is { description, cases }: not seedable, and its cases are the table\'s, in order, 82 for mp.settings and 7 for mp.tiles', () => {
    const data = load('v2-perm-settings.json');
    assert.deepEqual(Object.keys(data).sort(), ['cases', 'description']);
    const expected = expectedCases();
    assert.equal(expected.filter((c) => c.key === 'mp.settings').length, 82);
    assert.equal(expected.filter((c) => c.key === 'mp.tiles').length, 7);
    assert.equal(data.cases.length, expected.length);
    assert.equal(new Set(data.cases.map((c) => `${c.key} ${c.name}`)).size, data.cases.length, 'names are unique');
    data.cases.forEach((c, i) => {
      assert.deepEqual(Object.keys(c), ['key', 'name', 'value'], `case ${i + 1} has key, name and value`);
      assert.equal(JSON.stringify(c), JSON.stringify(expected[i]), `case ${i + 1} (${expected[i].name})`);
    });
  });

  test('every settings case reads without a throw, a patch keeps its other fields', () => {
    for (const c of load('v2-perm-settings.json').cases) {
      if (c.key === 'mp.settings') {
        const view = settingsView(c.value);
        assert.ok(view.particles.count <= view.particles.max, c.name);
        assert.ok(view.particles.max <= 1000000 && view.particles.count >= 0, c.name);
        const out = patchSettings(c.value, { showCreated: true });
        assert.equal(JSON.stringify({ ...out, showCreated: undefined }), JSON.stringify({ ...c.value, showCreated: undefined }), `${c.name}: only showCreated changes`);
      } else {
        const view = tilesView(c.value);
        assert.ok(Array.isArray(view.colors) && Array.isArray(view.icons), c.name);
        const out = patchTiles(c.value, { colors: view.colors });
        for (const k of Object.keys(c.value)) if (k !== 'colors') assert.equal(JSON.stringify(out[k]), JSON.stringify(c.value[k]), `${c.name}: ${k} is kept`);
      }
    }
  });
});

describe('v2-export-v2.json: an export v2 file (v1.2.5 item 22)', () => {
  const data = load('v2-export-v2.json');

  test('it is an export v2 as item 15 writes it: the members in that order, recognized as v2, not seedable', () => {
    assert.deepEqual(Object.keys(data), ['description', 'format', 'version', 'app', 'exportedAt', 'tasks', 'tiles', 'defaults', 'themes', 'settings']);
    assert.equal(data.format, 'master-procrastinator');
    assert.equal(data.version, 2);
    assert.equal(data.app, '1.3.0');
    assert.equal(Object.hasOwn(data, 'local'), false);
    const r = recognizeFile(text('v2-export-v2.json'));
    assert.equal(r.ok, true);
    assert.equal(r.shape, 'v2');
  });

  test('the tasks: the six shapes of the brief, and every object item passes itemView', () => {
    assert.equal(data.tasks.length, 6);
    const [icon, inline, marker, event, unknown, svg] = data.tasks;
    assert.equal(typeof icon.iconDataURL, 'string');
    assert.equal(typeof icon.iconId, 'string', 'a stale iconId beside the data');
    assert.equal(inline.attachments.length, 2);
    assert.equal(inline.attachments[1].dataURL, icon.iconDataURL, 'a PNG attachment with the icon\'s bytes');
    assert.notEqual(inline.attachments[1].name, icon.iconName, 'another name, so two records');
    assert.equal(marker.iconOmitted, true);
    assert.deepEqual(marker.attachments, [{ name: 'gone.pdf', type: 'application/pdf', omitted: true }]);
    assert.deepEqual([event.kind, event.dueTime, event.endTime, event.location, event.reminders], ['event', '14:00', '15:30', 'Room 12', [15, 60]]);
    assert.equal(unknown.kind, 'note');
    assert.ok(isObj(unknown.futureField));
    assert.deepEqual(svg.attachments.map((a) => a.type), ['image/svg+xml', 'text/plain']);
    assert.match(svg.attachments[0].dataURL, /^data:image\/svg\+xml;base64,/);
    for (const raw of data.tasks) assert.ok(itemView(raw, 0));
    const reused = ['t_ce_full_task', 't_ce_done_by_10', 't_ce_undone_by_10', 't_ce_title_by_10', 't_ce_full_event', 't_ce_undated_event', 't_ce_undismissed_event', 't_ce_done_event_undated'];
    for (const raw of data.tasks) assert.equal(reused.includes(raw.id), false, `${raw.id} is not one of v2-classic-edited.json's ids`);
  });

  test('tiles, defaults, themes and settings: the cases of the brief against v2-classic-edited.json and v2-themes.json', () => {
    const edited = load('v2-classic-edited.json').local;
    const themes = load('v2-themes.json').local['hw.mp_custom_themes_v1'];
    assert.equal(data.tiles.colors.some((c) => edited['mp.tiles'].colors.includes(c.toLowerCase()) && !edited['mp.tiles'].colors.includes(c)), true, 'a color equal to a local tile color in another letter case');
    assert.equal(data.tiles.icons.length, 2);
    assert.equal(data.tiles.icons[0], data.tasks[0].iconDataURL, 'the first tile icon equals the first task\'s icon');
    assert.deepEqual(Object.keys(data.defaults), ['color', 'icon']);
    assert.equal(data.defaults.color, '#10b981');
    assert.match(data.defaults.icon, /^data:image\/gif;base64,/);
    assert.equal(data.themes.length, 4);
    assert.equal(data.themes[0].id, themes[0].id);
    assert.notEqual(data.themes[0].vars['--bg'], themes[0].vars['--bg'], 'a copy: the same id with another --bg');
    assert.equal(JSON.stringify(data.themes[1]), JSON.stringify(themes[2]), 'equal to the third theme: unchanged');
    assert.match(data.themes[2].vars['--bg'], /^url\(/);
    assert.equal(data.themes[2].vars['--future-ok'], '#123456');
    assert.equal(typeof data.themes[2].shadow, 'string');
    assert.ok(isObj(data.themes[2].v2));
    assert.equal(data.themes[3].id, 'midnight');
    assert.equal(edited['mp.settings'].view, 'calendar');
    assert.deepEqual(data.settings, { view: 'list', sort: 'title', particles: { count: 2000000, max: 50000 }, toolbarSearch: 'yes', futureSetting: 'x' });
  });
});
