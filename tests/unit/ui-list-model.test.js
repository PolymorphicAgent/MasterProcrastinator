// Unit tests of src/ui/list-model.js (v1.3.6, item 8): everything the list decides that needs no DOM. Pure, in Node. Views are built with the real
// `itemView`, so the shapes are the store's.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): undated sorted first in `dueAsc`;
// the sort applied to Completed; the old `id#n` keys without escaping; a RegExp-based match (the `(` case); a kept-only Undo result that shows
// `Undone. ...`; a delete `noop` with `skipped` that shows nothing; v1.3.7 (item 7): `editReason` answering `repeatedEdit` for the FIRST occurrence of
// an id; fix1 (FX7-4): `editReason` answering null for an id-less view with an exact twin; `resultText` checking the store's causes before a `stage: 'files'` failure's own (a files failure showing `WORDS.full`).
// v1.4.0 (item 6): Past chosen by `completed` alone; `canRestore` without the over check; a task's location matched by the query; `past` left out of `sameModel`; no
// `dragFilter` branch; the tasks filter letting events through; the year always shown on an event's label; the sort applied to Past; `clearEvents` worded as `clear`;
// the dismissed and Past tags swapped; an event keeping its icon; a badge day with a leading zero; `canDismiss` ignoring past.
// v1.4.1 (item 3): `>` for `>=` at the due instant; untimed first in `dueAsc`; `dueDesc` not reversing the time order; `created` (and `doneOn`, `held`, the bell) left out of
// `sameModel`; the bell on a completed task; `hold` ignored (a held task in Completed); a held event; the year always shown or never shown in a completed or created line;
// an out-of-range stamp read as a date; a date-only task overdue on its day.
// v1.4.2 (item 4): `atTop` taken from `views` instead of `active`; `insert` true under a sort; each of the five move fields left out of `sameModel`; `views.find` per card (the
// counting proxy); the first twin accepted; `insertPlace`'s `before` not cut at a non-string, `after` not nearest first, the cap off by one; the moves' toasts worded as `Moved`;
// `other` ignored; a refused `inline` of a move not saying `moveInline` (or every action saying it); a refused `repeated` unmapped; `undoSwap` not following `undoMoves`' rows;
// `swapAlone` counting held entries; `now` ignored; the base reasons out of order; `swapHint` without the event mark.
// v1.4.3 (item 6): `selecting`, `selected` or `selectReason` left out of `sameModel`; `selected` true while select mode is off; `selectReason` taking the first twin
// only; `selectRange` taking `null` as an anchor, leaving a `null` in or keeping the click order; `bulkText` counting `shared` per entry, ordering its classes, keeping the lead
// at 0 or the Undo at 0 or on a Move `noop`, or giving a refusal an Undo; `bulkReasons` ignoring the sort or the filter, the store's reason not first, `bulkNoneActive` when
// `live` is not 0, `bulkOnlyInline` when only some are inline; `bulkUndoText` answering `bulkUndoBack` for a non-removal or `bulkUndoNone` for a removal; the delete question's skip
// sentence when `k` is 0.
// v1.5.0 (item 1): `compareDue` putting date-only before timed (F3's order).
// v1.4.4 (item 6): `errorTextOf` not exported; `file-gone` or `stage: 'look'` falling to `failed` or `fileNotStored`; the look checked after the cause
// (a full or lock-wait look saying the store's cause).
// v1.5.2 (item 2): `rescheduleReason` taking `moveFacts`' reasons (a search or sort refusing); the first twin accepted; `moveNoId` before `blockedReason`; `inline` not reading
// `moveInline`; `dateText` showing the year always or never; `eventLabel` not sharing it; `reschedule` missing from `MOVE_ACTIONS`; `date-changed` unmapped; the toast without
// its Undo; the date text dropped.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { itemView } from '../../src/core/schema.js';
import {
  ACTIONS, BULK_ACTIONS, COMPLETE_HOLD_MS, WORDS, arrange as arrangeAt, blockedReason, bulkReasons, bulkText, bulkUndoText, cardKeys, cardModel as cardModelAt, compareDue, dateText, dragReason, dueLabel, editReason,
  errorTextOf, eventLabel, focusAfter, insertPlace, moveFacts, readOnlyText, repeatReasons, rescheduleReason, resultText, sameModel, selectReason, selectRange, shortTitle, shownTitle, storeReason,
} from '../../src/ui/list-model.js';
import { SORT_OPTIONS } from '../../src/ui/searchbar.js';

const TODAY = '2026-12-19';
// v1.4.0 (item 6): `arrange` and `cardModel` need the caller's `now`. The older tests run at the matrix's clock; the new ones pass their own, and the TypeErrors are
// asked of `arrangeAt` and `cardModelAt`, which add nothing.
const NOW = new Date(2026, 11, 19, 10, 0).getTime();
const arrange = (views, opts = {}) => arrangeAt(views, { now: NOW, ...opts });
const cardModel = (v, ctx) => cardModelAt(v, ctx !== null && typeof ctx === 'object' ? { now: NOW, ...ctx } : ctx);
const view = (raw, index = 0) => itemView({ id: `t_${index}`, title: 'T', ...raw }, index);
const noId = (raw, index = 0) => itemView({ title: 'T', ...raw }, index);
const READY = Object.freeze({ phase: 'ready', readOnly: null, pendingForeign: null, inline: Object.freeze({ moving: false }) });
const titles = (views) => views.map((v) => v.title);

describe('importing the module in Node', () => {
  test('it loads with no document, and exports what the list uses', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    for (const f of [arrange, blockedReason, cardKeys, cardModel, dragReason, dueLabel, editReason, focusAfter, readOnlyText, resultText, sameModel, shortTitle, shownTitle, storeReason]) {
      assert.equal(typeof f, 'function');
    }
    assert.equal(Object.isFrozen(WORDS), true);
    assert.equal(Object.isFrozen(WORDS.readOnly), true);
    assert.equal(Object.isFrozen(ACTIONS), true);
  });

  test('the words are the brief\'s exact strings', () => {
    assert.equal(WORDS.emptyActive, 'Nothing here. Suspiciously productive.');
    assert.equal(WORDS.emptyCompleted, 'Nothing completed yet.');
    assert.equal(WORDS.noMatches, 'No matches.');
    assert.equal(WORDS.notStored, 'Files not in storage yet');
    assert.equal(WORDS.moving, 'Moving files…');
    assert.equal(WORDS.completed('x'), 'Completed “x”');
    assert.equal(WORDS.deleted('x'), 'Deleted “x”');
    assert.equal(WORDS.duplicated('x'), 'Duplicated “x”');
    assert.equal(WORDS.uncompleted, 'Moved back to Active');
    assert.equal(WORDS.colorSet, 'Color set');
    assert.equal(WORDS.moved, 'Moved');
    assert.equal(WORDS.undoSome, 'Undone. Changes made elsewhere were kept.');
    // Changes on purpose in v1.4.0 (item 6, point 13): the reasons and results that can name an event say "item".
    assert.equal(WORDS.undoChanged, 'Not undone: the item was changed in another tab.');
    assert.equal(WORDS.undoMissing, 'Nothing to undo: the item was deleted elsewhere.');
    assert.equal(WORDS.undoBack, 'Nothing to undo: the item is already back.');
    assert.equal(WORDS.missing, 'That item was deleted in another tab.');
    assert.equal(WORDS.readOnly.unreadable, "Your saved tasks can't be read, so nothing can be changed.");
    assert.equal(WORDS.readOnly['schema-newer'], 'A newer version of the app saved your tasks. Reload this page to update.');
    assert.equal(WORDS.readOnly['first-load'], "A safety backup couldn't be saved, so nothing can be changed.");
    assert.equal(WORDS.foreign, 'Another tab running an older version changed your tasks. Close it and reload this page.');
    assert.equal(WORDS.reload, 'This page has stopped saving. Reload it.');
    // Changes on purpose in v1.3.8 (item 11): `full` and `fileFull` point to the Data tab's Export and Storage instead of the classic version.
    assert.equal(WORDS.full, "Couldn't save: browser storage is full. Nothing was changed. Export your tasks (Ctrl+S) to keep a copy.");
    assert.equal(WORDS.lockWait, "Couldn't save: another tab is busy. Try again in a moment.");
    assert.equal(WORDS.stale, "Couldn't save: this tab couldn't read your latest tasks. Try again.");
    assert.equal(WORDS.failed, "Couldn't save your change. Try again, or reload the page.");
    assert.equal(WORDS.inline, "This item's files aren't in storage yet, so it can't be changed. You can still delete it.");
    assert.equal(WORDS.movingReason, "This item's files are being moved into storage. Try again in a moment.");
    assert.equal(WORDS.noId, "This item can't be dragged until it has been changed once here (complete it or set a color).");
    assert.equal(WORDS.repeatedId, "This item shares its id with another one, so it can't be dragged or deleted here. Open the classic version to delete it.");
    // Changes on purpose in v1.4.0 (FX10-5, point 13 completed): identicalTwin, inlineNoId, identicalTwinEdit, undoBack, dragSearch and dragSort say "item" / "drag items" too.
    assert.equal(WORDS.identicalTwin, "This item has no id and another one is exactly like it, so it can't be deleted here. Open the classic version to delete it.");
    assert.equal(WORDS.inlineNoId, "This item's files aren't in storage yet, and it has no id, so it can't be deleted here. Open the classic version to delete it.");
    assert.equal(WORDS.dragSearch, 'Clear the search to drag items.');
    assert.equal(WORDS.dragSort, 'Choose Manual order to drag items.');
    assert.equal(WORDS.unreadableList, "Your saved tasks can't be read, so none are shown. Nothing has been changed.");
    // v1.3.7 (item 7)
    assert.equal(WORDS.edit, 'Edit');
    assert.equal(WORDS.editLabel('x'), 'Edit x');
    assert.equal(WORDS.added('x'), 'Added “x”');
    assert.equal(WORDS.saved('x'), 'Saved “x”');
    assert.equal(WORDS.repeatedEdit, "This item shares its id with an earlier one, so it can't be changed here. Open the classic version to change it.");
    assert.equal(WORDS.identicalTwinEdit, "This item has no id and another one is exactly like it, so it can't be changed here. Open the classic version to change it.");
    assert.equal(WORDS.filesDown, "File storage isn't available right now, so files can't be added.");
    assert.equal(WORDS.fileNotStored, "Couldn't store the chosen file, so nothing was saved. Your tasks are safe.");
    assert.equal(WORDS.fileFull, "Couldn't store the chosen file: storage is full. Nothing was saved. Settings › Data shows what uses the space.");
    assert.match(WORDS.inlineDelete, /^This item holds files that couldn't be moved into storage\. Deleting it deletes them too, for good once the Undo is gone\./);
    // Changes on purpose in v1.3.8 (item 11): the question's last sentence
    assert.match(WORDS.inlineDelete, / To keep a copy, export your tasks first\.$/);
    assert.doesNotMatch(WORDS.inlineDelete, /classic/);
    // v1.3.8 (item 11): Clear completed
    assert.equal(WORDS.cleared(1, 0), 'Cleared 1 completed task');
    assert.equal(WORDS.cleared(3, 0), 'Cleared 3 completed tasks');
    assert.equal(WORDS.cleared(3, 2), "Cleared 3 completed tasks; 2 kept: their files aren't in storage yet");
    assert.equal(WORDS.cleared(1, 1), "Cleared 1 completed task; 1 kept: their files aren't in storage yet");
    assert.equal(WORDS.nothingToClear, 'Nothing to clear.');
  });

  test('v1.4.0 (item 6): the words of events, the Past section and the type filter', () => {
    assert.equal(WORDS.inlineDeleteTitle, 'Delete this item?');
    assert.equal(WORDS.dismissed('x'), 'Dismissed “x”');
    assert.equal(WORDS.restored('x'), 'Restored “x”');
    assert.equal(WORDS.clearedEvents(1, 0), 'Cleared 1 past or dismissed event');
    assert.equal(WORDS.clearedEvents(3, 0), 'Cleared 3 past or dismissed events');
    assert.equal(WORDS.clearedEvents(3, 2), "Cleared 3 past or dismissed events; 2 kept: their files aren't in storage yet");
    assert.equal(WORDS.clearedEvents(3, 0, 2), 'Cleared 3 past or dismissed events; 2 stay: they share an id with another item');
    assert.equal(WORDS.clearedEvents(1, 1, 1), "Cleared 1 past or dismissed event; 1 kept: their files aren't in storage yet; 1 stay: they share an id with another item");
    assert.equal(WORDS.dismiss, '✕ Dismiss');
    assert.equal(WORDS.dismissLabel('x'), 'Dismiss x');
    assert.equal(WORDS.restore, '↺ Restore');
    assert.equal(WORDS.restoreLabel('x'), 'Restore x');
    assert.deepEqual([WORDS.eventTag, WORDS.pastTag, WORDS.dismissedTag], ['Event', 'Past event', 'Dismissed']);
    assert.equal(WORDS.eventMark, "Events aren't completed. Dismiss them or let them pass.");
    assert.deepEqual([WORDS.noDate, WORDS.setDate], ['No date', 'set a date']);
    assert.equal(WORDS.location('Room 4'), '📍 Room 4');
    assert.equal(WORDS.pastSummary(3), 'Past & dismissed events (3)');
    assert.equal(WORDS.emptyPast, 'No past or dismissed events.');
    assert.equal(WORDS.dragFilter, 'Choose All types to drag items.');
    assert.equal(WORDS.activeLabel, 'Active tasks and events');
    assert.equal(WORDS.pastLabel, 'Past and dismissed events');
  });
});

describe('cardKeys', () => {
  test('ordinary ids are their own keys; a repeat gets #n from the second occurrence', () => {
    const views = [view({ id: 'x' }, 0), view({ id: 'x' }, 1), view({ id: 'x' }, 2), view({ id: 't_abc123' }, 3)];
    assert.deepEqual(cardKeys(views), ['x', 'x#2', 'x#3', 't_abc123']);
  });

  test('the ids x, x, x#2 and an id-less view at index 0 give four distinct keys', () => {
    const views = [view({ id: 'x' }, 1), view({ id: 'x' }, 2), view({ id: 'x#2' }, 3), noId({}, 0)];
    const keys = cardKeys(views);
    assert.deepEqual(keys, ['x', 'x#2', 'x\\#2', '@0']);
    assert.equal(new Set(keys).size, 4);
  });

  test('__proto__, toString, constructor, a"] and ids with the escape characters are plain, distinct keys', () => {
    const ids = ['__proto__', 'toString', 'constructor', 'hasOwnProperty', 'a"]', 'a b', '#', '@0', '\\', 'x\\', 'x#', 'x\\#2', '@'];
    const views = ids.map((id, i) => view({ id }, i));
    const keys = cardKeys(views);
    assert.equal(new Set(keys).size, ids.length);
    assert.equal(keys[0], '__proto__');
    assert.equal(keys[1], 'toString');
    assert.equal(keys[7], '\\@0', 'an id that looks like an id-less key is escaped');
    assert.equal(keys[6], '\\#');
  });

  test('over every id of up to four characters from `x`, `#`, `@`, `\\` and `2`, with each id twice, all keys are distinct', () => {
    const alphabet = ['x', '#', '@', '\\', '2'];
    const ids = [];
    const build = (prefix, depth) => {
      if (prefix !== '') ids.push(prefix);
      if (depth === 4) return;
      for (const c of alphabet) build(prefix + c, depth + 1);
    };
    build('', 0);
    const views = [...ids, ...ids].map((id, i) => view({ id }, i));
    views.push(noId({}, 9990), noId({}, 9991));
    const keys = cardKeys(views);
    assert.equal(new Set(keys).size, keys.length);
  });

  test('an id-less view is @index of its place in the stored list, else of its place in the array', () => {
    assert.deepEqual(cardKeys([noId({}, 4), noId({}, 7)]), ['@4', '@7']);
    assert.deepEqual(cardKeys([{ id: null, index: null }, { id: null }]), ['@0', '@1']);
  });

  test('a non-array and a non-object view are TypeErrors naming cardKeys', () => {
    assert.throws(() => cardKeys('x'), (e) => e instanceof TypeError && /^cardKeys: /.test(e.message));
    assert.throws(() => cardKeys([null]), (e) => e instanceof TypeError && /^cardKeys: /.test(e.message));
  });
});

describe('arrange: the query', () => {
  const views = [
    view({ title: 'Buy milk', description: 'two litres' }, 0),
    view({ title: 'Call Anna', description: 'About the MILK order' }, 1),
    view({ title: 'Done milk', description: '', completed: true }, 2),
    view({ title: 'Other', description: 'nothing', completed: true }, 3),
    view({ title: '', description: '' }, 4),
  ];

  test('an empty query matches everything and keeps both sections in stored order', () => {
    const r = arrange(views, { query: '', sort: 'manual' });
    assert.deepEqual(titles(r.active), ['Buy milk', 'Call Anna', '']);
    assert.deepEqual(titles(r.completed), ['Done milk', 'Other']);
    assert.equal(Object.isFrozen(r), true);
    assert.equal(Object.isFrozen(r.active), true);
    assert.equal(Object.isFrozen(r.completed), true);
  });

  test('the title or the description matches, ignoring case, and both sections are filtered', () => {
    const r = arrange(views, { query: 'milk', sort: 'manual' });
    assert.deepEqual(titles(r.active), ['Buy milk', 'Call Anna']);
    assert.deepEqual(titles(r.completed), ['Done milk']);
  });

  test('the query is trimmed; a query of spaces matches everything', () => {
    assert.deepEqual(titles(arrange(views, { query: '  MILK \t' }).active), ['Buy milk', 'Call Anna']);
    assert.equal(arrange(views, { query: '   ' }).active.length, 3);
  });

  test('the shown title is searched: an empty title is (Untitled)', () => {
    assert.deepEqual(arrange(views, { query: 'untitled' }).active.map((v) => v.index), [4]);
  });

  test('a query that is regular-expression syntax matches literally', () => {
    const odd = [
      view({ title: 'what (now' }, 0), view({ title: 'range [a-z' }, 1), view({ title: 'anything' }, 2), view({ title: 'a.*b' }, 3),
      view({ title: 'back\\slash' }, 4), view({ title: 'plain' }, 5),
    ];
    assert.deepEqual(titles(arrange(odd, { query: '(' }).active), ['what (now']);
    assert.deepEqual(titles(arrange(odd, { query: '[a-' }).active), ['range [a-z']);
    assert.deepEqual(titles(arrange(odd, { query: '.*' }).active), ['a.*b']);
    assert.deepEqual(titles(arrange(odd, { query: '\\' }).active), ['back\\slash']);
    assert.deepEqual(titles(arrange(odd, { query: 'a.b' }).active), []);
  });

  test('a query that matches nothing gives two empty sections', () => {
    const r = arrange(views, { query: 'zzz' });
    assert.equal(r.active.length, 0);
    assert.equal(r.completed.length, 0);
  });

  test('a non-array, a non-string query and an unknown sort are TypeErrors naming arrange', () => {
    for (const call of [() => arrange('x'), () => arrange(views, { query: 5 }), () => arrange(views, { sort: 'newest' }), () => arrange(views, { sort: 'constructor' })]) {
      assert.throws(call, (e) => e instanceof TypeError && /^arrange: /.test(e.message));
    }
  });
});

describe('arrange: the sort', () => {
  test('manual keeps the stored order', () => {
    const vs = [view({ title: 'b', due: '2026-12-02' }, 0), view({ title: 'a', due: '2026-12-01' }, 1)];
    assert.deepEqual(titles(arrange(vs, { sort: 'manual' }).active), ['b', 'a']);
  });

  const dated = [
    view({ title: 'none1', due: '' }, 0), view({ title: 'dec10', due: '2026-12-10' }, 1), view({ title: 'none2', due: '' }, 2),
    view({ title: 'dec01', due: '2026-12-01' }, 3), view({ title: 'dec10b', due: '2026-12-10' }, 4), view({ title: 'jan', due: '2027-01-05' }, 5),
  ];

  test('dueAsc: soonest first, undated last, ties in stored order', () => {
    assert.deepEqual(titles(arrange(dated, { sort: 'dueAsc' }).active), ['dec01', 'dec10', 'dec10b', 'jan', 'none1', 'none2']);
  });

  test('compareDue (v1.5.0, the calendar\'s order) is the Due date sort\'s: timed by time before date-only, undated last, equal ones in stored order', () => {
    const vs = [
      view({ title: 'none', due: '' }, 0), view({ title: 'allday', due: '2026-12-10' }, 1), view({ title: 'pm', due: '2026-12-10', dueTime: '13:00' }, 2),
      view({ title: 'early', due: '2026-12-09' }, 3), view({ title: 'am', due: '2026-12-10', dueTime: '09:00' }, 4),
      view({ title: 'allday2', due: '2026-12-10' }, 5), view({ title: 'event', kind: 'event', due: '2026-12-10', dueTime: '13:00' }, 6),
    ];
    const want = ['early', 'am', 'pm', 'event', 'allday', 'allday2', 'none'];
    assert.deepEqual(titles([...vs].sort(compareDue)), want);
    assert.deepEqual(titles(arrange(vs, { sort: 'dueAsc', now: new Date(2026, 11, 1).getTime() }).active), want);
    assert.equal(compareDue(vs[1], vs[5]), 0);
    assert.equal(compareDue(vs[0], view({ due: '' }, 9)), 0);
    assert.ok(compareDue(vs[4], vs[1]) < 0 && compareDue(vs[1], vs[4]) > 0, 'a time comes before a date alone');
  });

  test('dueDesc: latest first, undated still last, ties in stored order', () => {
    assert.deepEqual(titles(arrange(dated, { sort: 'dueDesc' }).active), ['jan', 'dec10', 'dec10b', 'dec01', 'none1', 'none2']);
  });

  test('only Active is sorted: Completed keeps stored order, filtered', () => {
    const vs = [
      view({ title: 'c-late', due: '2026-12-30', completed: true }, 0), view({ title: 'a-b', due: '2026-12-05' }, 1),
      view({ title: 'c-early', due: '2026-12-01', completed: true }, 2), view({ title: 'a-a', due: '2026-12-02' }, 3),
    ];
    for (const sort of ['dueAsc', 'dueDesc', 'title']) {
      assert.deepEqual(titles(arrange(vs, { sort }).completed), ['c-late', 'c-early'], sort);
    }
    assert.deepEqual(titles(arrange(vs, { sort: 'dueAsc' }).active), ['a-a', 'a-b']);
  });

  test('title: natural and case-insensitive, Task 2 before Task 10, ties in stored order', () => {
    const vs = [
      view({ title: 'Task 10' }, 0), view({ title: 'task 2' }, 1), view({ title: 'Banana' }, 2), view({ title: 'apple' }, 3), view({ title: 'Task 2' }, 4),
      view({ title: 'Task 1' }, 5),
    ];
    const out = arrange(vs, { sort: 'title' }).active;
    assert.deepEqual(titles(out), ['apple', 'Banana', 'Task 1', 'task 2', 'Task 2', 'Task 10']);
    assert.deepEqual(out.map((v) => v.index), [3, 2, 5, 1, 4, 0]);
  });

  test('the filter and the sort together', () => {
    const vs = [view({ title: 'b milk', due: '2026-12-09' }, 0), view({ title: 'a', due: '2026-12-01' }, 1), view({ title: 'c milk', due: '2026-12-02' }, 2)];
    assert.deepEqual(titles(arrange(vs, { query: 'milk', sort: 'dueAsc' }).active), ['c milk', 'b milk']);
  });
});

describe('dueLabel', () => {
  const label = (raw) => dueLabel(view(raw), TODAY);

  test('F3\'s words over a table of dates around a fixed today', () => {
    const table = [
      [{ due: '' }, 'No date', 'none'],
      [{ due: '2026-12-19' }, 'Today • due today', 'today'],
      [{ due: '2026-12-20' }, 'Dec 20, 2026 • due tomorrow', 'upcoming'],
      [{ due: '2026-12-25' }, 'Dec 25, 2026 • due in 6 days', 'upcoming'],
      [{ due: '2027-01-02' }, 'Jan 2, 2027 • due in 14 days', 'upcoming'],
      [{ due: '2026-12-18' }, 'Dec 18, 2026 • overdue 1 day', 'overdue'],
      [{ due: '2026-12-01' }, 'Dec 1, 2026 • overdue 18 days', 'overdue'],
      [{ due: '2025-12-19' }, 'Dec 19, 2025 • overdue 365 days', 'overdue'],
    ];
    for (const [raw, text, state] of table) assert.deepEqual({ ...label(raw) }, { text, state }, raw.due);
  });

  test('a completed view shows its date alone, and no date for a completed view without one', () => {
    assert.deepEqual({ ...label({ due: '2026-12-01', completed: true }) }, { text: 'Dec 1, 2026', state: 'none' });
    assert.deepEqual({ ...label({ due: '2026-12-19', completed: true }) }, { text: 'Dec 19, 2026', state: 'none' });
    assert.deepEqual({ ...label({ due: '', completed: true }) }, { text: 'No date', state: 'none' });
  });

  test('a task is labeled as before, the result is frozen, and an invalid stored due is "No date"', () => {
    // Changes on purpose in v1.4.0 (item 6): this row said an event is labeled as a task; an event has `eventLabel` now (the tests below).
    assert.equal(label({ kind: 'note', due: '2026-12-20' }).text, 'Dec 20, 2026 • due tomorrow', 'an unknown kind is a task');
    assert.equal(Object.isFrozen(label({ due: '' })), true);
    assert.equal(label({ due: 'not a date' }).text, 'No date');
  });

  test('a bad view or a bad today is a TypeError naming dueLabel', () => {
    assert.throws(() => dueLabel(null, TODAY), /^TypeError: dueLabel: /);
    assert.throws(() => dueLabel(view({}), '2026-13-01'), /^TypeError: dueLabel: /);
    assert.throws(() => dueLabel(view({}), undefined), /^TypeError: dueLabel: /);
  });
});

describe('cardModel', () => {
  const ctx = (extra = {}) => ({ key: 'k', today: TODAY, ...extra });

  test('the fields of an ordinary card', () => {
    const v = view({ id: 't_1', title: 'Write', description: 'see **it**', color: '#7c3aed', due: '2026-12-20', iconId: 'f_icon1', completed: false }, 3);
    const m = cardModel(v, ctx());
    assert.deepEqual(Object.keys(m), ['key', 'id', 'title', 'completed', 'color', 'due', 'description', 'iconId', 'inlineIcon', 'attachments', 'inline', 'marker', 'reason', 'deleteReason',
      'kind', 'past', 'dismissed', 'over', 'tag', 'location', 'badge', 'canDismiss', 'canRestore', 'doneOn', 'created', 'bell', 'held',
      'canMove', 'topReason', 'bottomReason', 'swapReason', 'insert', 'selecting', 'selected', 'selectReason']); // Changes on purpose in v1.4.3 (item 6): the three select fields
    assert.equal(m.key, 'k');
    assert.equal(m.id, 't_1');
    assert.equal(m.title, 'Write');
    assert.equal(m.completed, false);
    assert.equal(m.color, '#7c3aed');
    assert.deepEqual({ ...m.due }, { text: 'Dec 20, 2026 • due tomorrow', state: 'upcoming' });
    assert.equal(m.description, 'see **it**');
    assert.equal(m.iconId, 'f_icon1');
    assert.equal(m.inlineIcon, false);
    assert.deepEqual(m.attachments, []);
    assert.equal(m.inline, false);
    assert.equal(m.marker, null);
    assert.equal(m.reason, null);
    assert.equal(m.deleteReason, null);
    // v1.4.0 (item 6): a task has the event fields at rest
    assert.deepEqual([m.kind, m.past, m.dismissed, m.over, m.tag, m.location, m.badge, m.canDismiss, m.canRestore], ['task', false, false, false, null, '', null, false, false]);
    // v1.4.1 (item 3): nothing of the new lines at rest
    assert.deepEqual([m.doneOn, m.created, m.bell, m.held], [null, null, null, false]);
    // v1.4.2 (item 4): no move facts given, so no move controls and no line
    assert.deepEqual([m.canMove, m.topReason, m.bottomReason, m.swapReason, m.insert], [false, null, null, null, false]);
    assert.equal(Object.isFrozen(m), true);
    assert.equal(Object.isFrozen(m.attachments), true);
  });

  test('an empty title is (Untitled), an empty attachment name is file, an item without a color has null', () => {
    const v = view({ title: '', attachments: [{ id: 'f_a1', name: '', type: '' }, { id: 'f_a2', name: 'doc.pdf', type: 'application/pdf' }] });
    const m = cardModel(v, ctx());
    assert.equal(m.title, '(Untitled)');
    assert.equal(m.color, null);
    assert.deepEqual(m.attachments.map((a) => ({ ...a })), [{ name: 'file', fileId: 'f_a1', inline: false }, { name: 'doc.pdf', fileId: 'f_a2', inline: false }]);
    assert.equal(Object.isFrozen(m.attachments[0]), true);
  });

  test('a reference whose id is not a file id has no fileId (it shows unavailable); files false makes every reference and the icon unavailable', () => {
    const v = view({ iconId: 'f_icon1', attachments: [{ id: 'bad id', name: 'x', type: '' }, { id: 'f_ok1', name: 'y', type: '' }] });
    assert.deepEqual(cardModel(v, ctx()).attachments.map((a) => a.fileId), [null, 'f_ok1']);
    const off = cardModel(v, ctx({ files: false }));
    assert.deepEqual(off.attachments.map((a) => a.fileId), [null, null]);
    assert.equal(off.iconId, null);
  });

  test('an inline card: the marker by moving, inlineIcon a boolean, and no field holds a data URL', () => {
    const v = view({
      id: 't_in', iconDataURL: 'data:image/png;base64,SECRETICONBYTES', iconName: 'i.png', iconType: 'image/png',
      attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,SECRETFILEBYTES' }, { id: 'f_ok1', name: 'ok', type: '' }],
    });
    const notYet = cardModel(v, ctx());
    assert.equal(notYet.inline, true);
    assert.equal(notYet.marker, WORDS.notStored);
    assert.equal(notYet.inlineIcon, true);
    assert.equal(notYet.reason, WORDS.inline);
    assert.equal(notYet.deleteReason, null);
    assert.deepEqual(notYet.attachments.map((a) => ({ ...a })), [{ name: 'a.txt', fileId: null, inline: true }, { name: 'ok', fileId: 'f_ok1', inline: false }]);
    const moving = cardModel(v, ctx({ moving: true }));
    assert.equal(moving.marker, WORDS.moving);
    assert.equal(moving.reason, WORDS.movingReason);
    for (const m of [notYet, moving]) {
      const printed = JSON.stringify(m);
      assert.doesNotMatch(printed, /data:|SECRET|base64/);
      assert.equal(typeof m.inlineIcon, 'boolean');
    }
  });

  test('an inline view without a string id has Delete blocked too, with inlineNoId as both reasons', () => {
    const v = noId({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] });
    const m = cardModel(v, ctx());
    assert.equal(m.id, null);
    assert.equal(m.reason, WORDS.inlineNoId);
    assert.equal(m.deleteReason, WORDS.inlineNoId);
    assert.equal(cardModel(v, ctx({ moving: true })).reason, WORDS.movingReason, 'a moving card gives the moving reason, Delete stays blocked by the missing id');
    assert.equal(cardModel(v, ctx({ moving: true })).deleteReason, WORDS.inlineNoId);
  });

  test('repeatReasons: every card of a repeated id (the first too) and every id-less card with an exact twin refuse Delete (FX6-2)', () => {
    const a1 = view({ id: 'dup', title: 'A' }, 0);
    const other = view({ id: 'o' }, 1);
    const a2 = view({ id: 'dup', title: 'B' }, 2);
    assert.deepEqual(repeatReasons([a1, other, a2]), [WORDS.repeatedId, null, WORDS.repeatedId]);
    assert.deepEqual(repeatReasons([other]), [null]);
    assert.deepEqual(repeatReasons([]), []);
    // without an id: the same task twice (the places differ), one that differs, and a lone one
    const x1 = noId({ title: 'X' }, 0);
    const y = noId({ title: 'Y' }, 1);
    const x2 = noId({ title: 'X' }, 2);
    assert.deepEqual(repeatReasons([x1, y, x2]), [WORDS.identicalTwin, null, WORDS.identicalTwin]);
    assert.deepEqual(repeatReasons([x1, y]), [null, null]);
    assert.throws(() => repeatReasons(null), /^TypeError: repeatReasons: /);
  });

  test('cardModel: ctx.repeat is Delete\'s reason after the store\'s and the inline one, and not the card\'s other reason', () => {
    const v = view({});
    assert.equal(cardModel(v, ctx()).deleteReason, null);
    const m = cardModel(v, ctx({ repeat: WORDS.repeatedId }));
    assert.equal(m.deleteReason, WORDS.repeatedId);
    assert.equal(m.reason, null, 'Duplicate and the colors stay allowed');
    assert.equal(cardModel(v, ctx({ repeat: WORDS.repeatedId, blocked: WORDS.foreign })).deleteReason, WORDS.foreign);
    const inline = noId({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] });
    assert.equal(cardModel(inline, ctx({ repeat: WORDS.identicalTwin })).deleteReason, WORDS.inlineNoId);
  });

  test('a store reason is the card\'s reason and its Delete\'s, ahead of the item\'s', () => {
    const inline = view({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] });
    const plain = view({});
    for (const v of [inline, plain]) {
      const m = cardModel(v, ctx({ blocked: WORDS.foreign }));
      assert.equal(m.reason, WORDS.foreign);
      assert.equal(m.deleteReason, WORDS.foreign);
    }
  });

  test('the key is the context\'s, else the view\'s own key; a bad view or ctx is a TypeError naming cardModel', () => {
    assert.equal(cardModel(view({ id: 'a#b' }), { today: TODAY }).key, 'a\\#b');
    assert.equal(cardModel(noId({}, 6), { today: TODAY }).key, '@6');
    assert.throws(() => cardModel(null, ctx()), /^TypeError: cardModel: /);
    assert.throws(() => cardModel(view({}), null), /^TypeError: cardModel: /);
    assert.throws(() => cardModel(view({}), {}), /^TypeError: dueLabel: /);
  });

  test('a description or title that is not a string reads as the view gives it (empty, Untitled)', () => {
    const m = cardModel(itemView({ id: 't_x', title: 5, description: { a: 1 } }, 0), ctx());
    assert.equal(m.title, '(Untitled)');
    assert.equal(m.description, '');
  });
});

describe('sameModel', () => {
  const base = () => cardModel(view({ id: 't_1', title: 'A', due: '2026-12-20', attachments: [{ id: 'f_a1', name: 'n', type: '' }] }), { key: 'k', today: TODAY });

  test('equal models are the same, and every changed field is seen', () => {
    assert.equal(sameModel(base(), base()), true);
    const v = (raw, c = {}) => cardModel(view({ id: 't_1', title: 'A', due: '2026-12-20', attachments: [{ id: 'f_a1', name: 'n', type: '' }], ...raw }), { key: 'k', today: TODAY, ...c });
    const changed = [
      v({ title: 'B' }), v({ completed: true }), v({ color: '#7c3aed' }), v({ due: '2026-12-21' }), v({ description: 'd' }), v({ iconId: 'f_i1' }),
      v({ attachments: [{ id: 'f_a1', name: 'other', type: '' }] }), v({ attachments: [{ id: 'f_a2', name: 'n', type: '' }] }), v({ attachments: [] }),
      v({}, { key: 'j' }), v({}, { blocked: WORDS.foreign }), v({}, { today: '2026-12-20' }), v({ id: 't_2' }),
    ];
    changed.forEach((m, i) => assert.equal(sameModel(base(), m), false, `case ${i}`));
  });

  test('a non-model is not the same', () => {
    assert.equal(sameModel(base(), null), false);
    assert.equal(sameModel(undefined, base()), false);
  });
});

describe('blockedReason and dragReason', () => {
  const state = (over = {}) => ({ ...READY, ...over });
  const inline = (raw = {}, index = 0) => view({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }], ...raw }, index);

  test('a ready store and a plain view: no reason', () => {
    assert.equal(blockedReason(view({}), READY), null);
  });

  test('the order: closed or not loaded, read-only, pendingForeign, then the item', () => {
    const v = inline();
    const all = state({ phase: 'closed', readOnly: 'unreadable', pendingForeign: { source: 'x', cause: 'y' }, inline: { moving: true } });
    assert.equal(blockedReason(v, all), WORDS.reload);
    assert.equal(blockedReason(v, { ...all, phase: 'loading' }), WORDS.reload);
    assert.equal(blockedReason(v, { ...all, phase: 'new' }), WORDS.reload);
    assert.equal(blockedReason(v, { ...all, phase: 'read-only' }), WORDS.readOnly.unreadable);
    assert.equal(blockedReason(v, { ...all, phase: 'ready', readOnly: 'schema-newer' }), WORDS.readOnly['schema-newer']);
    assert.equal(blockedReason(v, { ...all, phase: 'ready', readOnly: null }), WORDS.foreign);
    assert.equal(blockedReason(v, { ...all, phase: 'ready', readOnly: null, pendingForeign: null }), WORDS.movingReason);
    assert.equal(blockedReason(v, { ...all, phase: 'ready', readOnly: null, pendingForeign: null, inline: { moving: false } }), WORDS.inline);
    assert.equal(blockedReason(view({}), { ...all, phase: 'ready', readOnly: null, pendingForeign: null }), null);
  });

  test('an inline view without a string id gives inlineNoId; while moving the moving reason comes first', () => {
    const v = noId({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] });
    assert.equal(blockedReason(v, READY), WORDS.inlineNoId);
    assert.equal(blockedReason(v, state({ inline: { moving: true } })), WORDS.movingReason);
  });

  test('every read-only reason and an unknown one', () => {
    for (const why of ['unreadable', 'schema-newer', 'first-load']) assert.equal(storeReason(state({ phase: 'read-only', readOnly: why })), WORDS.readOnly[why]);
    assert.equal(storeReason(state({ readOnly: 'constructor' })), WORDS.failed);
    assert.equal(storeReason(state({ readOnly: '__proto__' })), WORDS.failed);
    assert.equal(readOnlyText('first-load'), WORDS.readOnly['first-load']);
    assert.equal(storeReason(READY), null);
  });

  test('dragReason: blocked first, then no id, a repeated id, a query, a sort; else null', () => {
    const a = view({ id: 'a' }, 0);
    const views = [a, view({ id: 'b' }, 1)];
    const ctx = (over = {}) => ({ views, query: '', sort: 'manual', state: READY, ...over });
    assert.equal(dragReason(a, ctx()), null);
    assert.equal(dragReason(inline({ id: 'i' }, 2), ctx()), WORDS.inline);
    assert.equal(dragReason(a, ctx({ state: state({ readOnly: 'unreadable', phase: 'read-only' }) })), WORDS.readOnly.unreadable);
    assert.equal(dragReason(noId({}, 4), ctx()), WORDS.noId);
    assert.equal(dragReason(noId({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] }, 4), ctx()), WORDS.inlineNoId, 'blocked comes before noId');
    assert.equal(dragReason(a, ctx({ query: 'x' })), WORDS.dragSearch);
    assert.equal(dragReason(a, ctx({ query: '   ' })), null, 'a blank query filters nothing');
    assert.equal(dragReason(a, ctx({ sort: 'title' })), WORDS.dragSort);
    assert.equal(dragReason(a, ctx({ query: 'x', sort: 'title' })), WORDS.dragSearch, 'the query is named first');
  });

  test('a repeated id: the second occurrence is refused, the first is not', () => {
    const first = view({ id: 'dup' }, 0);
    const other = view({ id: 'o' }, 1);
    const second = view({ id: 'dup' }, 2);
    const views = [first, other, second];
    const ctx = { views, query: '', sort: 'manual', state: READY };
    assert.equal(dragReason(first, ctx), null);
    assert.equal(dragReason(other, ctx), null);
    assert.equal(dragReason(second, ctx), WORDS.repeatedId);
  });

  test('views without a stored index are told apart by identity', () => {
    const first = itemView({ id: 'dup', title: 'a' });
    const second = itemView({ id: 'dup', title: 'b' });
    const ctx = { views: [first, second], query: '', sort: 'manual', state: READY };
    assert.equal(first.index, null);
    assert.equal(dragReason(first, ctx), null);
    assert.equal(dragReason(second, ctx), WORDS.repeatedId);
  });

  test('a bad view or state is a TypeError naming the function', () => {
    assert.throws(() => blockedReason(null, READY), /^TypeError: blockedReason: /);
    assert.throws(() => blockedReason(view({}), null), /^TypeError: storeReason: /);
    assert.throws(() => dragReason(view({ id: 'a' }), { views: 'x', state: READY }), /^TypeError: dragReason: /);
  });
});

describe('shortTitle', () => {
  test('40 code points stay, 41 become 39 and an ellipsis, a non-string is empty', () => {
    const forty = 'a'.repeat(40);
    assert.equal(shortTitle(forty), forty);
    assert.equal(shortTitle(`${forty}b`), `${'a'.repeat(39)}…`);
    assert.equal(shortTitle(''), '');
    assert.equal(shortTitle(undefined), '');
    assert.equal(shortTitle(5), '');
  });

  test('an astral character counts as one code point and is never cut in half', () => {
    const rocket = '\u{1F680}';
    const forty = rocket.repeat(40);
    assert.equal(shortTitle(forty), forty);
    const cut = shortTitle(rocket.repeat(41));
    assert.equal(cut, `${rocket.repeat(39)}…`);
    assert.equal([...cut].length, 40);
    // a lone high surrogate at the edge is one code point of its own
    const lone = shortTitle(`${'a'.repeat(39)}\ud83d${'b'.repeat(5)}`);
    assert.equal(lone, `${'a'.repeat(39)}…`);
  });

  test('a very long title is cut without reading it all into a longer string', () => {
    const out = shortTitle('x'.repeat(1_000_000));
    assert.equal(out.length, 40);
  });
});

describe('focusAfter', () => {
  test('the next card that is still there, else the previous, else none', () => {
    assert.equal(focusAfter(['a', 'b', 'c'], ['a', 'c'], 'b'), 'c');
    assert.equal(focusAfter(['a', 'b', 'c'], ['a', 'b'], 'c'), 'b');
    assert.equal(focusAfter(['a', 'b', 'c'], ['b', 'c'], 'a'), 'b');
    assert.equal(focusAfter(['a'], [], 'a'), null);
    assert.equal(focusAfter(['a', 'b', 'c'], [], 'b'), null);
  });

  test('a card that went away together with its next one: the next that survives', () => {
    assert.equal(focusAfter(['a', 'b', 'c', 'd'], ['a', 'd'], 'b'), 'd');
    assert.equal(focusAfter(['a', 'b', 'c', 'd'], ['a'], 'c'), 'a');
  });

  test('a card still in its section, or not in the old one, needs no move', () => {
    assert.equal(focusAfter(['a', 'b'], ['a', 'b'], 'a'), null);
    assert.equal(focusAfter(['a', 'b'], ['a'], 'zz'), null);
  });

  test('bad arguments are a TypeError naming focusAfter', () => {
    assert.throws(() => focusAfter('ab', [], 'a'), /^TypeError: focusAfter: /);
  });
});

describe('resultText: a written result of the six actions says what happened, with Undo', () => {
  const written = { status: 'written', ctx: {} };
  const text = (action, result, title = 'Buy milk') => {
    const r = resultText(action, result, title);
    return r === null ? null : { text: r.text, kind: r.kind, undo: r.undo };
  };

  test('complete, uncomplete, duplicate, color, move', () => {
    assert.deepEqual(text('complete', written), { text: 'Completed “Buy milk”', kind: 'info', undo: true });
    assert.deepEqual(text('uncomplete', written), { text: 'Moved back to Active', kind: 'info', undo: true });
    assert.deepEqual(text('duplicate', written), { text: 'Duplicated “Buy milk”', kind: 'info', undo: true });
    assert.deepEqual(text('color', written), { text: 'Color set', kind: 'info', undo: true });
    assert.deepEqual(text('move', written), { text: 'Moved', kind: 'info', undo: true });
  });

  test('delete: Deleted with Undo when something was removed, with or without skipped items', () => {
    assert.deepEqual(text('delete', { ...written, removed: [{ id: 'a' }], skipped: [], missing: [] }), { text: 'Deleted “Buy milk”', kind: 'info', undo: true });
    assert.deepEqual(text('delete', { ...written, removed: [{ id: 'a' }], skipped: ['b'], missing: [] }), { text: 'Deleted “Buy milk”', kind: 'info', undo: true });
  });

  test('the title is the one given, shortened to 40 code points; an empty or missing one is (Untitled)', () => {
    assert.equal(resultText('complete', written, 'x'.repeat(50)).text, `Completed “${'x'.repeat(39)}…”`);
    assert.equal(resultText('duplicate', written, '').text, 'Duplicated “(Untitled)”');
    assert.equal(resultText('delete', { ...written, removed: [{}] }, undefined).text, 'Deleted “(Untitled)”');
  });

  test('add and edit: Added and Saved with Undo, the title shortened; a noop says nothing (v1.3.7)', () => {
    assert.deepEqual(text('add', written), { text: 'Added “Buy milk”', kind: 'info', undo: true });
    assert.deepEqual(text('edit', written), { text: 'Saved “Buy milk”', kind: 'info', undo: true });
    assert.equal(resultText('add', { ...written, id: 't_1', json: '{}' }, 'x'.repeat(50)).text, `Added “${'x'.repeat(39)}…”`);
    assert.equal(resultText('edit', written, '').text, 'Saved “(Untitled)”');
    assert.equal(resultText('add', { status: 'noop', ctx: {} }, 't'), null);
    assert.equal(resultText('edit', { status: 'noop', ctx: {} }, 't'), null);
  });

  test('a noop says nothing, for every action but a delete', () => {
    for (const action of ['complete', 'uncomplete', 'duplicate', 'color', 'move']) assert.equal(resultText(action, { status: 'noop', ctx: {} }, 't'), null, action);
  });
});

describe('resultText: a delete never ends silently', () => {
  const r = (action, result) => resultText(action, result, 't');

  test('skipped and nothing removed is the inline error, written or noop', () => {
    for (const status of ['written', 'noop']) {
      const out = r('delete', { status, removed: [], skipped: ['a'], missing: [] });
      assert.deepEqual({ text: out.text, kind: out.kind, undo: out.undo }, { text: WORDS.inline, kind: 'error', undo: false }, status);
    }
  });

  test('all targets missing is the missing error', () => {
    const out = r('delete', { status: 'noop', removed: [], skipped: [], missing: ['a'] });
    assert.deepEqual({ text: out.text, kind: out.kind, undo: out.undo }, { text: WORDS.missing, kind: 'error', undo: false });
  });

  test('nothing removed, skipped or missing says nothing; skipped wins over missing', () => {
    assert.equal(r('delete', { status: 'noop', removed: [], skipped: [], missing: [] }), null);
    assert.equal(r('delete', { status: 'noop', removed: [], skipped: ['a'], missing: ['b'] }).text, WORDS.inline);
  });
});

describe('resultText: errors', () => {
  const err = (result, action = 'complete') => {
    const out = resultText(action, result, 't');
    return out === null ? null : { text: out.text, kind: out.kind, undo: out.undo };
  };

  test('missing, for every action', () => {
    for (const action of ACTIONS) assert.deepEqual(err({ status: 'missing', ctx: {} }, action), { text: WORDS.missing, kind: 'error', undo: false }, action);
  });

  test('refused: inline, each read-only reason, foreign-pending, closed, not-loaded, and any other reason', () => {
    const refused = (extra) => err({ status: 'refused', ctx: {}, ...extra });
    assert.equal(refused({ reason: 'inline', ids: ['a'] }).text, WORDS.inline);
    assert.equal(refused({ reason: 'read-only', why: 'unreadable' }).text, WORDS.readOnly.unreadable);
    assert.equal(refused({ reason: 'read-only', why: 'schema-newer' }).text, WORDS.readOnly['schema-newer']);
    assert.equal(refused({ reason: 'read-only', why: 'first-load' }).text, WORDS.readOnly['first-load']);
    assert.equal(refused({ reason: 'read-only', why: 'nothing-known' }).text, WORDS.failed);
    assert.equal(refused({ reason: 'foreign-pending' }).text, WORDS.foreign);
    assert.equal(refused({ reason: 'closed' }).text, WORDS.reload);
    assert.equal(refused({ reason: 'not-loaded' }).text, WORDS.reload);
    // Changes on purpose in v1.3.7: a refusal with reason `files` (file storage is down) has its own text; it was the generic failure.
    assert.equal(refused({ reason: 'files', cause: 'unavailable' }).text, WORDS.filesDown);
    assert.equal(refused({ reason: 'files', fileIds: [] }).kind, 'error');
    assert.equal(refused({ reason: 'something-new' }).text, WORDS.failed);
    assert.equal(refused({ reason: 'inline' }).kind, 'error');
    assert.equal(refused({ reason: 'inline' }).undo, false);
  });

  test('failed: full, lock-wait, stale, and any other cause', () => {
    const failed = (cause) => err({ status: 'failed', cause, ctx: {} }).text;
    assert.equal(failed('full'), WORDS.full);
    assert.equal(failed('lock-wait'), WORDS.lockWait);
    assert.equal(failed('stale'), WORDS.stale);
    for (const cause of ['unavailable', 'timeout', 'stringify', 'closed', 'unstable', undefined]) assert.equal(failed(cause), WORDS.failed, String(cause));
  });

  test('failed with stage files: full is fileFull, any other cause fileNotStored, checked before the store\'s causes (v1.3.7)', () => {
    const files = (cause) => err({ status: 'failed', stage: 'files', cause, fileIds: [], ctx: {} }, 'add');
    assert.deepEqual(files('full'), { text: WORDS.fileFull, kind: 'error', undo: false });
    for (const cause of ['unavailable', 'timeout', 'lock-wait', 'stale', 'stringify', undefined]) assert.equal(files(cause).text, WORDS.fileNotStored, String(cause));
    // the same causes without the stage keep the store's own text
    assert.equal(err({ status: 'failed', cause: 'full', ctx: {} }, 'add').text, WORDS.full);
    assert.equal(err({ status: 'failed', cause: 'lock-wait', ctx: {} }, 'edit').text, WORDS.lockWait);
    for (const action of ACTIONS) assert.equal(err({ status: 'failed', stage: 'files', cause: 'full', ctx: {} }, action).text, WORDS.fileFull, action);
  });

  test('a refusal or failure of an Undo shows that error\'s text', () => {
    for (const action of ['undoUpdates', 'undoMoves', 'undoDuplicate', 'undoAdd', 'undoRemoval', 'undoClear']) {
      assert.equal(err({ status: 'refused', reason: 'read-only', why: 'unreadable', ctx: {} }, action).text, WORDS.readOnly.unreadable, action);
      assert.equal(err({ status: 'failed', cause: 'full', ctx: {} }, action).text, WORDS.full, action);
    }
  });

  test('an unknown action and a bad result are TypeErrors naming resultText', () => {
    assert.throws(() => resultText('nope', { status: 'written' }, 't'), /^TypeError: resultText: /);
    assert.throws(() => resultText('complete', null, 't'), /^TypeError: resultText: /);
    assert.throws(() => resultText('complete', { status: 5 }, 't'), /^TypeError: resultText: /);
    assert.throws(() => resultText('complete', 'written', 't'), /^TypeError: resultText: /);
  });
});

describe('a saved icon that is gone or not read (v1.4.4, item 6)', () => {
  const gone = { status: 'refused', reason: 'file-gone', ids: ['f_a'], ctx: {} };
  const look = (cause) => ({ status: 'failed', stage: 'look', cause, ctx: {} });

  test('the two sentences are the brief\'s', () => {
    assert.equal(WORDS.iconGone, "That icon's file is no longer stored. Choose another icon, or save without one.");
    assert.equal(WORDS.iconNotRead, "That icon's file can't be read right now. Try again in a moment.");
  });

  test('a task add and edit say them, as an error with no Undo', () => {
    for (const action of ['add', 'edit']) {
      assert.deepEqual({ ...resultText(action, gone, 'T') }, { text: WORDS.iconGone, kind: 'error', undo: false }, action);
      for (const cause of ['unavailable', 'timeout', 'lock', 'full', 'lock-wait']) {
        assert.deepEqual({ ...resultText(action, look(cause), 'T') }, { text: WORDS.iconNotRead, kind: 'error', undo: false }, `${action} ${cause}`);
      }
    }
  });

  test('errorTextOf is the same rule, and says nothing about a result that is no error', () => {
    assert.equal(errorTextOf(gone, 'edit'), WORDS.iconGone);
    assert.equal(errorTextOf(look('timeout'), 'saveIcon'), WORDS.iconNotRead);
    assert.equal(errorTextOf({ status: 'failed', stage: 'protect', cause: 'full' }, 'saveIcon'), WORDS.full);
    for (const status of ['written', 'noop']) assert.equal(errorTextOf({ status }, 'add'), null, status);
  });
});

describe('resultText: an Undo\'s own result (item 21\'s four rows)', () => {
  const shown = (action, result) => {
    const out = resultText(action, result, 't');
    return out === null ? null : { text: out.text, kind: out.kind, undo: out.undo };
  };
  const ok = (text, kind) => ({ text, kind, undo: false });

  test('row 1: everything undone shows nothing', () => {
    assert.equal(shown('undoUpdates', { status: 'written', restored: [{ id: 'a', fields: ['completed'] }], skipped: [], missing: [] }), null);
    assert.equal(shown('undoMoves', { status: 'written', moved: ['a'], skipped: [], missing: [] }), null);
    assert.equal(shown('undoDuplicate', { status: 'written', removed: ['a'], kept: [], missing: [] }), null);
    assert.equal(shown('undoRemoval', { status: 'written', reinserted: ['a'], skipped: [] }), null);
  });

  test('undoAdd follows undoDuplicate\'s rows (v1.3.7)', () => {
    assert.equal(shown('undoAdd', { status: 'written', removed: ['a'], kept: [], missing: [] }), null);
    assert.deepEqual(shown('undoAdd', { status: 'noop', removed: [], kept: ['a'], missing: [] }), ok(WORDS.undoChanged, 'error'));
    assert.deepEqual(shown('undoAdd', { status: 'noop', removed: [], kept: [], missing: ['a'] }), ok(WORDS.undoMissing, 'error'));
    assert.equal(shown('undoAdd', { status: 'written', removed: ['a'], kept: ['b'], missing: [] }).text, WORDS.undoSome);
    assert.equal(shown('undoAdd', { status: 'noop', removed: [], kept: ['a'], missing: [] }).undo, false);
  });

  test('row 2: something undone and something skipped or kept', () => {
    const some = ok(WORDS.undoSome, 'info');
    assert.deepEqual(shown('undoUpdates', { status: 'written', restored: [{ id: 'a', fields: ['completed'] }], skipped: [{ id: 'a', fields: [{ name: 'title', reason: 'changed' }] }], missing: [] }), some);
    assert.deepEqual(shown('undoUpdates', { status: 'written', restored: [{ id: 'a', fields: ['x'] }, { id: 'b', fields: ['x'] }], skipped: [], missing: ['c'] }), some);
    assert.deepEqual(shown('undoMoves', { status: 'written', moved: ['a'], skipped: ['b'], missing: [] }), some);
    assert.deepEqual(shown('undoRemoval', { status: 'written', reinserted: ['a'], skipped: ['b'] }), some);
  });

  test('row 3: nothing undone because something was changed or kept', () => {
    const changed = ok(WORDS.undoChanged, 'error');
    assert.deepEqual(shown('undoUpdates', { status: 'noop', restored: [], skipped: [{ id: 'a', fields: [{ name: 'completed', reason: 'changed' }] }], missing: [] }), changed);
    assert.deepEqual(shown('undoDuplicate', { status: 'noop', removed: [], kept: ['a'], missing: [] }), changed);
    assert.deepEqual(shown('undoUpdates', { status: 'noop', restored: [], skipped: [{ id: 'a', fields: [{ name: 'color', reason: 'refused' }] }], missing: [] }), changed);
  });

  test('row 3, an inline item: the inline text, not "changed in another tab"', () => {
    assert.deepEqual(shown('undoUpdates', { status: 'noop', restored: [], skipped: [{ id: 'a', fields: [{ name: 'completed', reason: 'inline' }] }], missing: [] }), ok(WORDS.inline, 'error'));
    assert.deepEqual(shown('undoMoves', { status: 'noop', moved: [], skipped: ['a'], missing: [] }), ok(WORDS.inline, 'error'));
  });

  test('row 4: nothing found', () => {
    const missing = ok(WORDS.undoMissing, 'error');
    assert.deepEqual(shown('undoUpdates', { status: 'noop', restored: [], skipped: [], missing: ['a'] }), missing);
    assert.deepEqual(shown('undoMoves', { status: 'noop', moved: [], skipped: [], missing: ['a'] }), missing);
    assert.deepEqual(shown('undoMoves', { status: 'noop', moved: [], skipped: [], missing: [null] }), missing);
    assert.deepEqual(shown('undoDuplicate', { status: 'noop', removed: [], kept: [], missing: ['a'] }), missing);
    assert.deepEqual(shown('undoRemoval', { status: 'noop', reinserted: [], skipped: ['a', 'b'] }), ok(WORDS.undoBack, 'info'));
  });

  test('a noop that found nothing to report shows nothing, and a changed item wins over a missing one', () => {
    assert.equal(shown('undoMoves', { status: 'noop', moved: [], skipped: [], missing: [] }), null, 'already in place');
    assert.equal(shown('undoRemoval', { status: 'noop', reinserted: [], skipped: [] }), null);
    assert.equal(shown('undoUpdates', { status: 'noop', restored: [], skipped: [{ id: 'a', fields: [{ name: 'x', reason: 'changed' }] }], missing: ['b'] }).text, WORDS.undoChanged);
  });

  test('an Undo toast carries no Undo of its own', () => {
    const out = resultText('undoDuplicate', { status: 'noop', removed: [], kept: ['a'], missing: [] }, 't');
    assert.equal(out.undo, false);
    assert.equal(resultText('undoMoves', { status: 'written', moved: ['a'], skipped: ['b'], missing: [] }, 't').undo, false);
  });
});

describe('resultText: Clear completed and its Undo (v1.3.8, item 11)', () => {
  const shown = (action, result) => {
    const out = resultText(action, result, 'ignored');
    return out === null ? null : { text: out.text, kind: out.kind, undo: out.undo };
  };

  test('ACTIONS gains clear and undoClear, after edit and after undoRemoval', () => {
    assert.ok(ACTIONS.includes('clear') && ACTIONS.includes('undoClear'));
    assert.ok(ACTIONS.indexOf('clear') > ACTIONS.indexOf('edit'));
    assert.ok(ACTIONS.indexOf('undoClear') > ACTIONS.indexOf('undoRemoval'));
  });

  test('written: the count with Undo; the held ones named; one task is singular; the title is never used', () => {
    assert.deepEqual(shown('clear', { status: 'written', removed: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], skipped: [], missing: [] }), { text: 'Cleared 3 completed tasks', kind: 'info', undo: true });
    assert.deepEqual(shown('clear', { status: 'written', removed: [{ id: 'a' }], skipped: [], missing: [] }), { text: 'Cleared 1 completed task', kind: 'info', undo: true });
    assert.deepEqual(shown('clear', { status: 'written', removed: [{ id: 'a' }, { id: 'b' }], skipped: ['x', 'y', 'z'], missing: [] }), {
      text: "Cleared 2 completed tasks; 3 kept: their files aren't in storage yet", kind: 'info', undo: true,
    });
  });

  test('noop: Nothing to clear., an info with no Undo, also when only held tasks were skipped', () => {
    assert.deepEqual(shown('clear', { status: 'noop', removed: [], skipped: [], missing: [] }), { text: 'Nothing to clear.', kind: 'info', undo: false });
    assert.deepEqual(shown('clear', { status: 'noop', removed: [], skipped: ['x'], missing: [] }), { text: 'Nothing to clear.', kind: 'info', undo: false });
  });

  test('a refusal, a failure and missing are the store\'s error texts, as for every action', () => {
    assert.equal(shown('clear', { status: 'failed', cause: 'full', ctx: {} }).text, WORDS.full);
    assert.equal(shown('clear', { status: 'refused', reason: 'read-only', why: 'unreadable', ctx: {} }).text, WORDS.readOnly.unreadable);
    assert.equal(shown('clear', { status: 'refused', reason: 'foreign-pending', ctx: {} }).text, WORDS.foreign);
    assert.equal(shown('clear', { status: 'failed', cause: 'full', ctx: {} }).kind, 'error');
  });

  test('undoClear follows undoRemoval\'s rows exactly', () => {
    const some = { text: WORDS.undoSome, kind: 'info', undo: false };
    assert.equal(shown('undoClear', { status: 'written', reinserted: ['a', 'b'], skipped: [] }), null, 'all back shows nothing');
    assert.deepEqual(shown('undoClear', { status: 'written', reinserted: ['a'], skipped: ['b'] }), some);
    assert.deepEqual(shown('undoClear', { status: 'noop', reinserted: [], skipped: ['a', 'b'] }), { text: WORDS.undoBack, kind: 'info', undo: false });
    assert.equal(shown('undoClear', { status: 'noop', reinserted: [], skipped: [] }), null);
    for (const result of [
      { status: 'written', reinserted: ['a'], skipped: [] }, { status: 'written', reinserted: ['a'], skipped: ['b'] },
      { status: 'noop', reinserted: [], skipped: ['a'] }, { status: 'noop', reinserted: [], skipped: [] },
    ]) assert.deepEqual(shown('undoClear', result), shown('undoRemoval', result), JSON.stringify(result));
    assert.equal(shown('undoClear', { status: 'failed', cause: 'full', ctx: {} }).text, WORDS.full);
  });
});

describe('the models of real views, through the real store shapes', () => {
  test('every ACTIONS name is known to resultText, and the result objects are frozen', () => {
    for (const action of ACTIONS) assert.doesNotThrow(() => resultText(action, { status: 'noop', ctx: {} }, 't'), action);
    assert.equal(Object.isFrozen(resultText('color', { status: 'written' }, 't')), true);
    assert.equal(Object.isFrozen(arrange([view({})], {})), true);
  });
});

describe('editReason (v1.3.7, item 7)', () => {
  const NEWER = Object.freeze({ ...READY, readOnly: 'schema-newer' });

  test('an ordinary view is editable', () => {
    const views = [view({}, 0), view({}, 1)];
    assert.equal(editReason(views[0], { views, state: READY }), null);
    assert.equal(editReason(views[1], { views, state: READY }), null);
  });

  test('the store\'s reason comes first, then the inline reason', () => {
    const views = [view({}, 0)];
    assert.equal(editReason(views[0], { views, state: NEWER }), WORDS.readOnly['schema-newer']);
    assert.equal(editReason(views[0], { views, state: { ...READY, pendingForeign: { at: 1 } } }), WORDS.foreign);
    assert.equal(editReason(views[0], { views, state: { ...READY, phase: 'closed' } }), WORDS.reload);
    const inline = [view({ attachments: [{ name: 'a', dataURL: 'data:text/plain;base64,QQ==' }] }, 0)];
    assert.equal(editReason(inline[0], { views: inline, state: READY }), WORDS.inline);
    assert.equal(editReason(inline[0], { views: inline, state: { ...READY, inline: { moving: true } } }), WORDS.movingReason);
    // the store's reason wins over a repeated id
    const twins = [view({}, 0), itemView({ id: 't_0', title: 'second' }, 1)];
    assert.equal(editReason(twins[1], { views: twins, state: NEWER }), WORDS.readOnly['schema-newer']);
  });

  test('a repeated id: the first occurrence edits, every later one gives repeatedEdit', () => {
    const views = [itemView({ id: 't_x', title: 'first' }, 0), view({}, 1), itemView({ id: 't_x', title: 'second' }, 2), itemView({ id: 't_x', title: 'third' }, 3)];
    assert.equal(editReason(views[0], { views, state: READY }), null);
    assert.equal(editReason(views[1], { views, state: READY }), null);
    assert.equal(editReason(views[2], { views, state: READY }), WORDS.repeatedEdit);
    assert.equal(editReason(views[3], { views, state: READY }), WORDS.repeatedEdit);
  });

  test('an id-less view is editable; one that another id-less view is exactly like gives identicalTwinEdit, both of the twins (changes on purpose in v1.3.7 fix1, FX7-4)', () => {
    const lone = [noId({ title: 'a' }, 0), noId({ title: 'b' }, 1)];
    assert.equal(editReason(lone[0], { views: lone, state: READY }), null);
    assert.equal(editReason(lone[1], { views: lone, state: READY }), null);
    const views = [noId({ title: 'same' }, 0), view({}, 1), noId({ title: 'same' }, 2), noId({ title: 'other' }, 3)];
    assert.equal(editReason(views[0], { views, state: READY }), WORDS.identicalTwinEdit);
    assert.equal(editReason(views[2], { views, state: READY }), WORDS.identicalTwinEdit);
    assert.equal(editReason(views[1], { views, state: READY }), null, 'an id is not a twin');
    assert.equal(editReason(views[3], { views, state: READY }), null);
    const copy = noId({ title: 'same' }, 2); // a fresh view of the same item
    assert.equal(editReason(copy, { views, state: READY }), WORDS.identicalTwinEdit);
    assert.equal(editReason(views[0], { views, state: NEWER }), WORDS.readOnly['schema-newer'], 'the store\'s reason comes first');
    assert.equal(editReason(noId({ title: 'same' }, 9), { views, state: READY }), null, 'a view that is not in views has no twin to find');
  });

  test('a view that is a fresh copy of the first occurrence (same index) is still the first', () => {
    const views = [itemView({ id: 't_x', title: 'a' }, 0), itemView({ id: 't_x', title: 'b' }, 1)];
    const copy = itemView({ id: 't_x', title: 'a' }, 0);
    assert.equal(editReason(copy, { views, state: READY }), null);
  });

  test('a bad argument is a TypeError naming the function', () => {
    assert.throws(() => editReason(null, { views: [], state: READY }), /^TypeError: blockedReason: /);
    assert.throws(() => editReason(view({}), { views: 5, state: READY }), /^TypeError: editReason: /);
    assert.throws(() => editReason(view({}), { views: [], state: null }), /^TypeError: storeReason: /);
  });
});

// ---------- v1.4.0, item 6: events ----------

const ev = (raw, index = 0) => view({ kind: 'event', due: '2026-12-19', ...raw }, index);
const ctxAt = (extra = {}) => ({ key: 'k', today: TODAY, now: NOW, ...extra });

describe('eventLabel and dueLabel of an event (v1.4.0)', () => {
  const label = (raw, today = TODAY) => ({ ...eventLabel(ev(raw), today) });

  test('the weekday date, the year only when it is not today\'s, and the times as given', () => {
    assert.deepEqual(label({ dueTime: '14:00', endTime: '16:00' }), { text: 'Sat, Dec 19 • 2:00 PM – 4:00 PM', state: 'none' });
    assert.deepEqual(label({}), { text: 'Sat, Dec 19', state: 'none' });
    assert.deepEqual(label({ due: '2027-01-05', dueTime: '18:00' }), { text: 'Tue, Jan 5, 2027 • 6:00 PM', state: 'none' });
    assert.deepEqual(label({ dueTime: '22:00', endTime: '01:00' }), { text: 'Sat, Dec 19 • 10:00 PM – 1:00 AM', state: 'none' }, 'an overnight range as given');
    assert.deepEqual(label({ dueTime: '09:30' }), { text: 'Sat, Dec 19 • 9:30 AM', state: 'none' });
    assert.deepEqual(label({ due: '2025-12-19' }), { text: 'Fri, Dec 19, 2025', state: 'none' }, 'a past year shows too');
  });

  test('an end with no start shows no time', () => {
    assert.deepEqual(label({ endTime: '09:00' }), { text: 'Sat, Dec 19', state: 'none' });
  });

  test('the state is always none: no overdue, today or relative text, also for a dismissed or over event', () => {
    for (const raw of [{ due: '2026-12-18' }, { due: '2026-12-19' }, { due: '2026-12-20' }, { due: '2026-12-18', completed: true }]) {
      const l = label(raw);
      assert.equal(l.state, 'none', JSON.stringify(raw));
      assert.doesNotMatch(l.text, /overdue|due |Today|tomorrow/);
    }
  });

  test('an undated event is "No date • set a date"', () => {
    assert.deepEqual(label({ due: '' }), { text: 'No date • set a date', state: 'none' });
    assert.deepEqual(label({ due: '', dueTime: '09:30' }), { text: 'No date • set a date', state: 'none' });
    assert.deepEqual(label({ due: 'not a date' }), { text: 'No date • set a date', state: 'none' });
  });

  test('dueLabel gives an event its eventLabel, a task and an unknown kind their own', () => {
    assert.deepEqual({ ...dueLabel(ev({ dueTime: '14:00' }), TODAY) }, { text: 'Sat, Dec 19 • 2:00 PM', state: 'none' });
    assert.deepEqual({ ...dueLabel(view({ kind: 'task', due: '2026-12-19' }), TODAY) }, { text: 'Today • due today', state: 'today' });
    assert.deepEqual({ ...dueLabel(view({ kind: 'note', due: '2026-12-19' }), TODAY) }, { text: 'Today • due today', state: 'today' });
    assert.equal(Object.isFrozen(eventLabel(ev({}), TODAY)), true);
  });

  test('a bad view or today is a TypeError naming eventLabel', () => {
    assert.throws(() => eventLabel(null, TODAY), /^TypeError: eventLabel: /);
    assert.throws(() => eventLabel(ev({}), undefined), /^TypeError: eventLabel: /);
    assert.throws(() => eventLabel(ev({}), '2026-13-01'), /^TypeError: eventLabel: /);
  });
});

describe('arrange: sections, the type and the location (v1.4.0)', () => {
  const DAY = 24 * 3600 * 1000;
  const set = [
    view({ title: 'task active', due: '2026-12-21' }, 0),
    view({ title: 'task done', completed: true }, 1),
    ev({ title: 'ev today', dueTime: '14:00', endTime: '16:00', location: 'Room 4' }, 2),
    ev({ title: 'ev over', due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }, 3),
    ev({ title: 'ev dismissed', due: '2026-12-22', completed: true }, 4),
    ev({ title: 'ev undated', due: '', dueTime: '09:30', location: 'Lab' }, 5),
    ev({ title: 'ev dismissed undated', due: '', completed: true }, 6),
    view({ title: 'note active', kind: 'note', due: '2026-12-20' }, 7),
    view({ title: 'note done', kind: 'note', completed: true }, 8),
    view({ title: 'task located', location: 'Room 4' }, 9),
  ];

  test('every view goes to exactly one section: past (dismissed or over), else completed, else active', () => {
    const r = arrange(set);
    assert.deepEqual(titles(r.active), ['task active', 'ev today', 'ev undated', 'note active', 'task located']);
    assert.deepEqual(titles(r.completed), ['task done', 'note done']);
    assert.deepEqual(titles(r.past), ['ev over', 'ev dismissed', 'ev dismissed undated']);
    assert.equal(r.active.length + r.completed.length + r.past.length, set.length);
    for (const part of [r, r.active, r.completed, r.past]) assert.equal(Object.isFrozen(part), true);
  });

  test('the clock moves an event between sections and nothing else', () => {
    const end = new Date(2026, 11, 19, 16, 0).getTime();
    assert.deepEqual(titles(arrange(set, { now: end - 1 }).past), ['ev over', 'ev dismissed', 'ev dismissed undated']);
    assert.deepEqual(titles(arrange(set, { now: end }).past), ['ev today', 'ev over', 'ev dismissed', 'ev dismissed undated'], 'at its end it is over');
    assert.deepEqual(titles(arrange(set, { now: end + 40 * DAY }).active), ['task active', 'ev undated', 'note active', 'task located'], 'an undated event is never over');
  });

  test('the type filters all three sections: tasks are every view whose kind is not event', () => {
    const t = arrange(set, { type: 'tasks' });
    assert.deepEqual(titles(t.active), ['task active', 'note active', 'task located']);
    assert.deepEqual(titles(t.completed), ['task done', 'note done']);
    assert.deepEqual(titles(t.past), []);
    const e = arrange(set, { type: 'events' });
    assert.deepEqual(titles(e.active), ['ev today', 'ev undated']);
    assert.deepEqual(titles(e.completed), []);
    assert.deepEqual(titles(e.past), ['ev over', 'ev dismissed', 'ev dismissed undated']);
    assert.deepEqual(titles(arrange(set, { type: 'all' }).active), titles(arrange(set).active));
  });

  test('the query matches an event\'s location, never a task\'s, in every section', () => {
    assert.deepEqual(titles(arrange(set, { query: 'room 4' }).active), ['ev today'], 'the task with a stored location is not matched');
    assert.deepEqual(titles(arrange(set, { query: 'LAB' }).active), ['ev undated']);
    const withPastLocation = [...set, ev({ title: 'old', due: '2026-12-01', location: 'Hall' }, 10)];
    assert.deepEqual(titles(arrange(withPastLocation, { query: 'hall' }).past), ['old']);
    assert.deepEqual(titles(arrange(set, { query: 'room 4', type: 'tasks' }).active), [], 'the type and the query both apply');
    assert.deepEqual(titles(arrange(set, { query: 'lab', type: 'events' }).active), ['ev undated']);
  });

  test('the sort orders Active only: events and tasks interleave by due, undated last, Completed and Past keep stored order', () => {
    const vs = [
      ev({ title: 'e-dec21', due: '2026-12-21' }, 0), view({ title: 't-dec20', due: '2026-12-20' }, 1), ev({ title: 'e-undated', due: '' }, 2),
      view({ title: 't-dec22', due: '2026-12-22' }, 3), ev({ title: 'p2', due: '2026-12-02', completed: true }, 4), ev({ title: 'p1', due: '2026-12-01', completed: true }, 5),
      ev({ title: 'e-dec20', due: '2026-12-20' }, 6),
    ];
    assert.deepEqual(titles(arrange(vs, { sort: 'dueAsc' }).active), ['t-dec20', 'e-dec20', 'e-dec21', 't-dec22', 'e-undated']);
    assert.deepEqual(titles(arrange(vs, { sort: 'dueDesc' }).active), ['t-dec22', 'e-dec21', 't-dec20', 'e-dec20', 'e-undated']);
    for (const sort of ['dueAsc', 'dueDesc', 'title']) assert.deepEqual(titles(arrange(vs, { sort }).past), ['p2', 'p1'], sort);
  });

  test('a bad now or type is a TypeError naming arrange and the argument', () => {
    for (const now of [undefined, NaN, Infinity, '5', null]) assert.throws(() => arrangeAt(set, { now }), /^TypeError: arrange: now must be a finite number$/, String(now));
    assert.throws(() => arrangeAt(set), /^TypeError: arrange: now must be/);
    for (const type of ['task', 'EVENTS', '', 5, null, 'constructor']) assert.throws(() => arrangeAt(set, { now: NOW, type }), /^TypeError: arrange: type must be one of the three types$/, String(type));
  });
});

describe('cardModel of an event (v1.4.0)', () => {
  const model = (raw, extra = {}) => cardModelAt(ev(raw), ctxAt(extra));
  const FIELDS = ['kind', 'past', 'dismissed', 'over', 'tag', 'location', 'canDismiss', 'canRestore'];
  const pick = (m) => Object.fromEntries(FIELDS.map((f) => [f, m[f]]));

  test('an upcoming event: Event tag, Dismiss, no Restore, its badge and location', () => {
    const m = model({ dueTime: '14:00', endTime: '16:00', location: '  Room 4 ' });
    assert.deepEqual(pick(m), { kind: 'event', past: false, dismissed: false, over: false, tag: 'Event', location: '  Room 4 ', canDismiss: true, canRestore: false });
    assert.deepEqual({ ...m.badge }, { month: 'DEC', day: '19' });
    assert.equal(Object.isFrozen(m.badge), true);
    assert.deepEqual({ ...m.due }, { text: 'Sat, Dec 19 • 2:00 PM – 4:00 PM', state: 'none' });
  });

  test('a dismissed upcoming event can be restored; a dismissed event that is over cannot', () => {
    assert.deepEqual(pick(model({ due: '2026-12-22', completed: true })),
      { kind: 'event', past: true, dismissed: true, over: false, tag: 'Dismissed', location: '', canDismiss: false, canRestore: true });
    assert.deepEqual(pick(model({ due: '2026-12-10', completed: true })),
      { kind: 'event', past: true, dismissed: true, over: true, tag: 'Dismissed', location: '', canDismiss: false, canRestore: false });
  });

  test('FX10-7: a card\'s past is the one predicate\'s (isPastEvent), for a task, an upcoming, a dismissed and an over event; the tag still reads dismissed and over', () => {
    assert.equal(model({ kind: 'task', completed: true }).past, false, 'a task is never past');
    assert.equal(model({ due: '2026-12-22' }).past, false);
    assert.equal(model({ due: '2026-12-22', completed: true }).past, true, 'dismissed: past');
    assert.equal(model({ due: '2026-12-10' }).past, true, 'over: past');
    assert.equal(model({ due: '2026-12-10', completed: true }).tag, 'Dismissed', 'the tag still tells dismissed from over');
  });

  test('an over, undismissed event is a Past event with neither button', () => {
    assert.deepEqual(pick(model({ due: '2026-12-18', dueTime: '09:00', endTime: '10:00' })),
      { kind: 'event', past: true, dismissed: false, over: true, tag: 'Past event', location: '', canDismiss: false, canRestore: false });
  });

  test('an undated event: the dashed badge, never over, Dismiss; dismissed it can be restored', () => {
    const m = model({ due: '', dueTime: '09:30', location: 'Lab' });
    assert.deepEqual({ ...m.badge }, { month: '---', day: '?' });
    assert.deepEqual(pick(m), { kind: 'event', past: false, dismissed: false, over: false, tag: 'Event', location: 'Lab', canDismiss: true, canRestore: false });
    const d = model({ due: '', completed: true });
    assert.deepEqual([d.past, d.canRestore, d.tag], [true, true, 'Dismissed']);
  });

  test('the badge day has no leading zero and the month is in capitals', () => {
    assert.deepEqual({ ...model({ due: '2027-01-05' }).badge }, { month: 'JAN', day: '5' });
    assert.deepEqual({ ...model({ due: '2026-03-31' }).badge }, { month: 'MAR', day: '31' });
  });

  test('the moment of its end is the moment it is over (now is the draw\'s)', () => {
    const v = ev({ dueTime: '14:00', endTime: '16:00' });
    const end = new Date(2026, 11, 19, 16, 0).getTime();
    assert.equal(cardModelAt(v, ctxAt({ now: end - 1 })).over, false);
    const at = cardModelAt(v, ctxAt({ now: end }));
    assert.deepEqual([at.over, at.past, at.tag, at.canDismiss], [true, true, 'Past event', false]);
  });

  test('an event has no picture: iconId is null, the stored icon untouched; the same item as a task shows it', () => {
    assert.equal(model({ iconId: 'f_icon1' }).iconId, null);
    assert.equal(cardModelAt(view({ iconId: 'f_icon1' }), ctxAt()).iconId, 'f_icon1');
  });

  test('a task, a completed task and an unknown kind have no event fields', () => {
    for (const raw of [{}, { completed: true }, { kind: 'task', completed: true }, { kind: 'note' }, { kind: 'note', completed: true, due: '2026-12-01' }]) {
      const m = cardModelAt(view(raw), ctxAt());
      assert.deepEqual(pick(m), { kind: 'task', past: false, dismissed: false, over: false, tag: null, location: '', canDismiss: false, canRestore: false }, JSON.stringify(raw));
      assert.equal(m.badge, null);
    }
  });

  test('a task\'s stored location is not shown', () => {
    assert.equal(cardModelAt(view({ location: 'Room 4' }), ctxAt()).location, '');
  });

  test('the reasons are the same as for a task: the store\'s, else the inline one', () => {
    assert.equal(model({}, { blocked: WORDS.foreign }).reason, WORDS.foreign);
    const inline = ev({ attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] });
    assert.equal(cardModelAt(inline, ctxAt()).reason, WORDS.inline);
  });

  test('now is required: a missing or non-finite one is a TypeError naming cardModel', () => {
    for (const now of [undefined, NaN, Infinity, '5', null]) assert.throws(() => cardModelAt(ev({}), { key: 'k', today: TODAY, now }), /^TypeError: cardModel: ctx\.now must be a finite number$/, String(now));
    assert.throws(() => cardModelAt(ev({}), { key: 'k', today: TODAY }), /^TypeError: cardModel: /);
  });
});

describe('sameModel sees every event field (v1.4.0)', () => {
  const base = () => cardModelAt(ev({ title: 'E', due: '2026-12-19', dueTime: '14:00', endTime: '16:00', location: 'Room' }), ctxAt());
  const at = (raw, c = {}) => cardModelAt(ev({ title: 'E', due: '2026-12-19', dueTime: '14:00', endTime: '16:00', location: 'Room', ...raw }), ctxAt(c));

  test('equal events are the same', () => {
    assert.equal(sameModel(base(), base()), true);
  });

  test('a clock move that changes past, over, the tag and canRestore alone is seen', () => {
    const end = new Date(2026, 11, 19, 16, 0).getTime();
    const before = at({ completed: true }, { now: end - 1 });
    const after = at({ completed: true }, { now: end });
    assert.deepEqual([before.over, after.over, before.canRestore, after.canRestore], [false, true, true, false]);
    assert.equal(sameModel(before, after), false, 'over and canRestore changed with nothing stored');
    assert.equal(sameModel(at({}, { now: end - 1 }), at({}, { now: end })), false, 'past and the tag changed with nothing stored');
  });

  test('each field alone: kind, location, the badge, the label', () => {
    const changed = [
      cardModelAt(view({ title: 'E', due: '2026-12-19' }), ctxAt()), // kind (and more)
      at({ location: 'Hall' }), at({ location: '' }), at({ due: '2026-12-20' }), at({ due: '' }), at({ due: '2027-12-19' }), at({ dueTime: '15:00' }), at({ completed: true }),
    ];
    changed.forEach((m, i) => assert.equal(sameModel(base(), m), false, `case ${i}`));
  });

  test('every new field on its own: a model that differs in one only is not the same', () => {
    const a = base();
    for (const [field, value] of [['kind', 'task'], ['past', true], ['dismissed', true], ['over', true], ['tag', 'Past event'], ['location', 'Elsewhere'], ['canDismiss', false], ['canRestore', true]]) {
      assert.notEqual(a[field], value, field);
      assert.equal(sameModel(a, { ...a, [field]: value }), false, field);
    }
  });

  test('the badge is compared by month and day, not by identity; a task\'s null badge differs from an event\'s', () => {
    const a = base();
    const b = { ...base(), badge: { ...base().badge } };
    assert.equal(sameModel(a, b), true);
    assert.equal(sameModel(a, { ...b, badge: { month: 'JAN', day: '19' } }), false);
    assert.equal(sameModel(a, { ...b, badge: { month: 'DEC', day: '20' } }), false);
    assert.equal(sameModel(a, { ...b, badge: null }), false);
    assert.equal(sameModel({ ...a, badge: null }, a), false);
  });
});

describe('dragReason with the type filter (v1.4.0)', () => {
  const views = [ev({ id: 'e1' }, 0), view({ id: 't1' }, 1)];
  const ctx = (over = {}) => ({ views, query: '', sort: 'manual', type: 'all', state: READY, ...over });

  test('an event is draggable as a task is; a type other than all is dragFilter', () => {
    assert.equal(dragReason(views[0], ctx()), null);
    assert.equal(dragReason(views[1], ctx()), null);
    assert.equal(dragReason(views[0], { views, state: READY }), null, 'type defaults to all');
    assert.equal(dragReason(views[0], ctx({ type: 'events' })), WORDS.dragFilter);
    assert.equal(dragReason(views[1], ctx({ type: 'tasks' })), WORDS.dragFilter);
  });

  test('the order: blocked, no id, repeated id, the query, then the type, then the sort', () => {
    assert.equal(dragReason(views[0], ctx({ type: 'events', query: 'x' })), WORDS.dragSearch);
    assert.equal(dragReason(views[0], ctx({ type: 'events', sort: 'title' })), WORDS.dragFilter);
    assert.equal(dragReason(views[0], ctx({ type: 'events', state: { ...READY, readOnly: 'unreadable', phase: 'read-only' } })), WORDS.readOnly.unreadable);
    assert.equal(dragReason(noId({ kind: 'event' }, 2), ctx({ type: 'events' })), WORDS.noId);
  });
});

describe('resultText and ACTIONS of events (v1.4.0)', () => {
  const written = { status: 'written', ctx: {} };
  const shown = (action, result, title = 'Team sync') => {
    const r = resultText(action, result, title);
    return r === null ? null : { text: r.text, kind: r.kind, undo: r.undo };
  };

  test('ACTIONS gains dismiss, restore and clearEvents', () => {
    for (const a of ['dismiss', 'restore', 'clearEvents']) assert.ok(ACTIONS.includes(a), a);
  });

  test('a written dismiss and restore say what happened, with Undo, the title shortened', () => {
    assert.deepEqual(shown('dismiss', written), { text: 'Dismissed “Team sync”', kind: 'info', undo: true });
    assert.deepEqual(shown('restore', written), { text: 'Restored “Team sync”', kind: 'info', undo: true });
    assert.equal(resultText('dismiss', written, 'x'.repeat(50)).text, `Dismissed “${'x'.repeat(39)}…”`);
    assert.equal(resultText('restore', written, '').text, 'Restored “(Untitled)”');
  });

  test('a noop says nothing; a refusal, a failure and missing are the usual error texts', () => {
    for (const a of ['dismiss', 'restore']) {
      assert.equal(resultText(a, { status: 'noop', ctx: {} }, 't'), null, a);
      assert.equal(shown(a, { status: 'missing', ctx: {} }).text, WORDS.missing);
      assert.equal(shown(a, { status: 'refused', reason: 'inline', ctx: {} }).text, WORDS.inline);
      assert.equal(shown(a, { status: 'failed', cause: 'full', ctx: {} }).kind, 'error');
    }
  });

  test('FX10-8: clearEvents counts `shared` (a repeated-id twin the store kept) in its own clause, never in the files clause; Clear completed ignores a `shared` field', () => {
    assert.deepEqual(shown('clearEvents', { status: 'written', removed: [{}, {}], skipped: [], shared: ['t_dup'], missing: [] }), {
      text: 'Cleared 2 past or dismissed events; 1 stay: they share an id with another item', kind: 'info', undo: true,
    });
    assert.deepEqual(shown('clearEvents', { status: 'written', removed: [{}], skipped: ['h'], shared: ['a', null], missing: [] }), {
      text: "Cleared 1 past or dismissed event; 1 kept: their files aren't in storage yet; 2 stay: they share an id with another item", kind: 'info', undo: true,
    });
    assert.equal(shown('clearEvents', { status: 'written', removed: [{}], skipped: [], missing: [] }).text, 'Cleared 1 past or dismissed event', 'no shared field: no clause');
    assert.equal(shown('clear', { status: 'written', removed: [{}], skipped: [], shared: ['x'], missing: [] }).text, 'Cleared 1 completed task');
    assert.deepEqual(shown('clearEvents', { status: 'noop', removed: [], skipped: [], shared: ['t_dup'], missing: [] }), { text: 'Nothing to clear.', kind: 'info', undo: false });
  });

  test('clearEvents: the count with Undo, the singular, the kept clause; nothing removed is Nothing to clear.', () => {
    assert.deepEqual(shown('clearEvents', { status: 'written', removed: [{}, {}, {}], skipped: [], missing: [] }), { text: 'Cleared 3 past or dismissed events', kind: 'info', undo: true });
    assert.deepEqual(shown('clearEvents', { status: 'written', removed: [{}], skipped: [], missing: [] }), { text: 'Cleared 1 past or dismissed event', kind: 'info', undo: true });
    assert.deepEqual(shown('clearEvents', { status: 'written', removed: [{}, {}], skipped: ['x', 'y', 'z'], missing: [] }), {
      text: "Cleared 2 past or dismissed events; 3 kept: their files aren't in storage yet", kind: 'info', undo: true,
    });
    assert.deepEqual(shown('clearEvents', { status: 'noop', removed: [], skipped: ['x'], missing: [] }), { text: 'Nothing to clear.', kind: 'info', undo: false });
    assert.equal(shown('clearEvents', { status: 'failed', cause: 'full', ctx: {} }).text, WORDS.full);
    assert.equal(shown('clearEvents', { status: 'refused', reason: 'read-only', why: 'unreadable', ctx: {} }).text, WORDS.readOnly.unreadable);
  });

  test('clear is unchanged: it still says completed tasks', () => {
    assert.equal(shown('clear', { status: 'written', removed: [{}, {}], skipped: [], missing: [] }).text, 'Cleared 2 completed tasks');
  });

  test('their Undos are the existing rows: undoUpdates and undoClear', () => {
    assert.equal(shown('undoUpdates', { status: 'written', restored: [{}], skipped: [], missing: [] }), null);
    assert.deepEqual(shown('undoUpdates', { status: 'written', restored: [], skipped: [{ fields: [{ field: 'completed', reason: 'changed' }] }], missing: [] }),
      { text: WORDS.undoChanged, kind: 'error', undo: false }, 'an Undo after classic un-completed the event: reported, never overwritten');
    assert.equal(shown('undoClear', { status: 'written', reinserted: ['a'], skipped: [] }), null);
  });
});

// ---------- v1.4.1 (item 3): the due time, the order within a date, the hold, the metaline ----------

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

describe('the words of v1.4.1', () => {
  test('the exact strings', () => {
    assert.equal(WORDS.overdueNow, 'overdue');
    assert.equal(WORDS.completedOn('Dec 2'), 'completed Dec 2');
    assert.equal(WORDS.completedUnknown, 'completed (date unknown)');
    assert.equal(WORDS.createdOn('Nov 28'), 'created Nov 28');
    assert.equal(WORDS.createdUnknown, 'created (date unknown)');
    assert.equal(WORDS.reminders(['1 hour before']), 'Reminders: 1 hour before');
    assert.equal(WORDS.reminders(['1 hour before', '1 day before']), 'Reminders: 1 hour before, 1 day before');
    assert.equal(COMPLETE_HOLD_MS, 600);
  });
});

describe('dueLabel: the due time and the passed rule (v1.4.1, item 3)', () => {
  const lbl = (raw, now) => ({ ...dueLabel(view(raw), TODAY, now) });

  test('each example of the brief, at 10:00 today', () => {
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '14:00' }, NOW), { text: 'Today 2:00 PM • due today', state: 'today' });
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '08:30' }, NOW), { text: 'Today 8:30 AM • overdue', state: 'overdue' });
    assert.deepEqual(lbl({ due: '2026-12-16', dueTime: '17:00' }, NOW), { text: 'Dec 16, 2026 5:00 PM • overdue 3 days', state: 'overdue' });
    assert.deepEqual(lbl({ due: '2026-12-02', dueTime: '23:59', completed: true }, NOW), { text: 'Dec 2, 2026 11:59 PM', state: 'none' });
    assert.deepEqual(lbl({ due: '2026-12-20', dueTime: '23:59' }, NOW), { text: 'Dec 20, 2026 11:59 PM • due tomorrow', state: 'upcoming' });
    assert.deepEqual(lbl({ due: '2026-12-25', dueTime: '00:00' }, NOW), { text: 'Dec 25, 2026 12:00 AM • due in 6 days', state: 'upcoming' });
  });

  test('without now there is no passed rule: every two-argument row keeps its text', () => {
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '08:30' }), { text: 'Today 8:30 AM • due today', state: 'today' });
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '08:30' }, undefined), { text: 'Today 8:30 AM • due today', state: 'today' });
  });

  test('the instant: one ms before is due today, at the instant it is overdue', () => {
    const due = at(2026, 12, 19, 14, 0);
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '14:00' }, due - 1), { text: 'Today 2:00 PM • due today', state: 'today' });
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '14:00' }, due), { text: 'Today 2:00 PM • overdue', state: 'overdue' });
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '14:00' }, due + 1), { text: 'Today 2:00 PM • overdue', state: 'overdue' });
  });

  test('a date-only task stays "due today" until the day ends, at any time of day', () => {
    for (const now of [at(2026, 12, 19, 0, 0), at(2026, 12, 19, 14, 0), at(2026, 12, 19, 23, 59)]) {
      assert.deepEqual(lbl({ due: '2026-12-19' }, now), { text: 'Today • due today', state: 'today' });
    }
  });

  test('a completed timed task shows its date and time and nothing about the passed moment', () => {
    assert.deepEqual(lbl({ due: '2026-12-19', dueTime: '08:30', completed: true }, NOW), { text: 'Dec 19, 2026 8:30 AM', state: 'none' });
  });

  test('a time on a view without a date is stale: No date, no time; an invalid 9:30 shows no time at all', () => {
    assert.deepEqual(lbl({ due: '', dueTime: '09:30' }, NOW), { text: 'No date', state: 'none' });
    assert.deepEqual(lbl({ due: '', dueTime: '09:30', completed: true }, NOW), { text: 'No date', state: 'none' });
    assert.deepEqual(lbl({ due: '2026-12-21', dueTime: '9:30' }, NOW), { text: 'Dec 21, 2026 • due in 2 days', state: 'upcoming' });
    // a hand-built view object that holds the invalid text as it is
    assert.deepEqual({ ...dueLabel({ due: '2026-12-19', dueTime: '9:30' }, TODAY, NOW) }, { text: 'Today • due today', state: 'today' });
    assert.deepEqual({ ...dueLabel({ due: '2026-12-19', dueTime: 930 }, TODAY, NOW) }, { text: 'Today • due today', state: 'today' });
  });

  test('an untimed view\'s text is exactly today\'s, with or without now', () => {
    for (const raw of [{ due: '' }, { due: '2026-12-19' }, { due: '2026-12-20' }, { due: '2026-12-18' }, { due: '2026-12-01', completed: true }]) {
      assert.deepEqual(lbl(raw, NOW), lbl(raw), JSON.stringify(raw));
    }
  });

  test('a time in a spring-forward gap moves forward: 2026-03-08 02:30 in New York is 03:30', () => {
    const saved = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const day = '2026-03-08';
      const gap = new Date(2026, 2, 8, 3, 30).getTime();
      assert.equal(new Date(gap).getHours(), 3, 'the zone took effect');
      const l = (now) => ({ ...dueLabel(view({ due: day, dueTime: '02:30' }), day, now) });
      assert.deepEqual(l(gap - 1), { text: 'Today 2:30 AM • due today', state: 'today' });
      assert.deepEqual(l(gap), { text: 'Today 2:30 AM • overdue', state: 'overdue' });
    } finally {
      if (saved === undefined) delete process.env.TZ;
      else process.env.TZ = saved;
    }
  });

  test('now must be a finite number when given; an event keeps its own label', () => {
    for (const bad of [NaN, Infinity, '5', null, {}]) assert.throws(() => dueLabel(view({}), TODAY, bad), /^TypeError: dueLabel: now must be a finite number$/, String(bad));
    const e = ev({ dueTime: '08:30', endTime: '09:00' });
    assert.deepEqual({ ...dueLabel(e, TODAY, NOW) }, { ...dueLabel(e, TODAY) });
    assert.equal(dueLabel(e, TODAY, NOW).state, 'none');
  });

  test('cardModel passes its now: the same task is due today before the instant and overdue after', () => {
    const v = view({ due: '2026-12-19', dueTime: '14:00' });
    assert.equal(cardModelAt(v, { key: 'k', today: TODAY, now: at(2026, 12, 19, 13, 59) }).due.state, 'today');
    assert.deepEqual({ ...cardModelAt(v, { key: 'k', today: TODAY, now: at(2026, 12, 19, 14, 0) }).due }, { text: 'Today 2:00 PM • overdue', state: 'overdue' });
  });
});

describe('arrange: the order within a date (v1.4.1, item 3)', () => {
  const trio = [
    view({ title: 'untimed', due: '2026-12-22' }, 0),
    view({ title: 'seven', due: '2026-12-22', dueTime: '07:15' }, 1),
    view({ title: 'six pm', due: '2026-12-22', dueTime: '18:00' }, 2),
    view({ title: 'undated', due: '' }, 3),
    view({ title: 'earlier day', due: '2026-12-21' }, 4),
  ];

  test('Due date soonest: the day first, then the times ascending, then date-only items; undated last', () => {
    assert.deepEqual(titles(arrange(trio, { sort: 'dueAsc' }).active), ['earlier day', 'seven', 'six pm', 'untimed', 'undated']);
  });

  test('Due date latest: the whole order reversed within a date (date-only first, then the times descending); undated still last', () => {
    assert.deepEqual(titles(arrange(trio, { sort: 'dueDesc' }).active), ['untimed', 'six pm', 'seven', 'earlier day', 'undated']);
  });

  test('ABOUT.md says where a timed task stands in each of the two Due date sorts (v2.0.0, R1-13-1)', () => {
    const about = fs.readFileSync(new URL('../../ABOUT.md', import.meta.url), 'utf8');
    const label = (value) => SORT_OPTIONS.find((o) => o.value === value).label;
    const latest = label('dueDesc').replace('Due date, ', '');
    assert.ok(about.includes(`in **${label('dueAsc')}** it comes before the date-only tasks of its day (in **${latest}**, after them)`), 'both orders, by the sorts\' own names');
  });

  test('equal date and time, or both date-only, keep the stored order in both directions', () => {
    const tie = [
      view({ title: 'a', due: '2026-12-22', dueTime: '09:00' }, 0),
      view({ title: 'b', due: '2026-12-22' }, 1),
      view({ title: 'c', due: '2026-12-22', dueTime: '09:00' }, 2),
      view({ title: 'd', due: '2026-12-22' }, 3),
      view({ title: 'e', due: '' }, 4),
      view({ title: 'f', due: '' }, 5),
    ];
    assert.deepEqual(titles(arrange(tie, { sort: 'dueAsc' }).active), ['a', 'c', 'b', 'd', 'e', 'f']);
    assert.deepEqual(titles(arrange(tie, { sort: 'dueDesc' }).active), ['b', 'd', 'a', 'c', 'e', 'f']);
  });

  test('a time with no date does not order anything (undated is undated); an invalid time is date-only', () => {
    const odd = [
      view({ title: 'stale time', due: '', dueTime: '09:30' }, 0),
      view({ title: 'dated', due: '2026-12-22' }, 1),
      view({ title: 'bad time', due: '2026-12-22', dueTime: '9:30' }, 2),
      view({ title: 'nine', due: '2026-12-22', dueTime: '09:00' }, 3),
    ];
    assert.deepEqual(titles(arrange(odd, { sort: 'dueAsc' }).active), ['nine', 'dated', 'bad time', 'stale time']);
  });

  test('an event counts by its start time, with a task of the same date', () => {
    const mix = [
      view({ title: 'task ten', due: '2026-12-22', dueTime: '10:00' }, 0),
      ev({ title: 'event nine', due: '2026-12-22', dueTime: '09:00', endTime: '12:00' }, 1),
      ev({ title: 'event all day', due: '2026-12-22' }, 2),
    ];
    assert.deepEqual(titles(arrange(mix, { sort: 'dueAsc' }).active), ['event nine', 'task ten', 'event all day']);
    assert.deepEqual(titles(arrange(mix, { sort: 'dueDesc' }).active), ['event all day', 'task ten', 'event nine']);
  });

  test('manual and title sorts do not look at times', () => {
    assert.deepEqual(titles(arrange(trio, { sort: 'manual' }).active), ['untimed', 'seven', 'six pm', 'undated', 'earlier day']);
  });
});

describe('arrange: the hold (v1.4.1, item 3)', () => {
  const list = [
    view({ title: 'a' }, 0),
    view({ title: 'b done', completed: true }, 1),
    view({ title: 'c' }, 2),
    view({ title: 'd done', completed: true }, 3),
  ];
  const held = (keys) => (v) => keys.includes(v.title);

  test('a held completed task is in Active in its manual place; the others stay in Completed', () => {
    const r = arrange(list, { hold: held(['b done']) });
    assert.deepEqual(titles(r.active), ['a', 'b done', 'c']);
    assert.deepEqual(titles(r.completed), ['d done']);
  });

  test('a held task is ordered as any Active view in a due sort', () => {
    const dated = [
      view({ title: 'late', due: '2026-12-30' }, 0),
      view({ title: 'held early', due: '2026-12-20', completed: true }, 1),
      view({ title: 'mid', due: '2026-12-25' }, 2),
    ];
    assert.deepEqual(titles(arrange(dated, { sort: 'dueAsc', hold: held(['held early']) }).active), ['held early', 'mid', 'late']);
    assert.deepEqual(titles(arrange(dated, { sort: 'dueAsc', hold: held(['held early']) }).completed), []);
  });

  test('without hold, or with one that says no, nothing changes', () => {
    assert.deepEqual(titles(arrange(list).completed), ['b done', 'd done']);
    assert.deepEqual(titles(arrange(list, { hold: () => false }).completed), ['b done', 'd done']);
    assert.deepEqual(titles(arrange(list, { hold: () => 'yes' }).completed), ['b done', 'd done'], 'only true holds');
  });

  test('an event is never held: a dismissed one is Past whatever hold says', () => {
    const mix = [ev({ title: 'dismissed', completed: true }, 0), view({ title: 'task done', completed: true }, 1)];
    const r = arrange(mix, { hold: () => true });
    assert.deepEqual(titles(r.past), ['dismissed']);
    assert.deepEqual(titles(r.active), ['task done']);
  });

  test('an active view is never asked about, a held view the filters drop is dropped', () => {
    const asked = [];
    arrange(list, { hold: (v) => { asked.push(v.title); return false; } });
    assert.deepEqual(asked, ['b done', 'd done']);
    assert.deepEqual(titles(arrange(list, { query: 'd done', hold: () => true }).active), ['d done']);
  });

  test('a hold that is not a function is a TypeError naming arrange', () => {
    for (const bad of [true, 'x', 5, null, {}]) assert.throws(() => arrange(list, { hold: bad }), /^TypeError: arrange: hold must be a function$/, String(bad));
  });
});

describe('cardModel: the completed line, the created line, the bell and the hold (v1.4.1, item 3)', () => {
  const m = (raw, extra = {}) => cardModelAt(view(raw), ctxAt(extra));
  const dec2 = at(2026, 12, 2, 12);
  const nov30 = at(2025, 11, 30, 12);

  test('doneOn: a completed task says completed with the short date, the year when it is not this year', () => {
    assert.equal(m({ completed: true, completedAt: dec2 }).doneOn, 'completed Dec 2');
    assert.equal(m({ completed: true, completedAt: nov30 }).doneOn, 'completed Nov 30, 2025');
    assert.equal(m({ completed: true, completedAt: at(2027, 1, 2, 12) }).doneOn, 'completed Jan 2, 2027');
  });

  test('doneOn: no stamp, or one that is no date, is "(date unknown)", and nothing is stamped', () => {
    assert.equal(m({ completed: true }).doneOn, WORDS.completedUnknown);
    assert.equal(m({ completed: true, completedAt: null }).doneOn, WORDS.completedUnknown);
    assert.equal(m({ completed: true, completedAt: 8.64e15 + 1 }).doneOn, WORDS.completedUnknown, 'out of the range of a Date');
    assert.equal(m({ completed: true, completedAt: -8.64e15 - 1 }).doneOn, WORDS.completedUnknown);
    assert.equal(cardModelAt({ ...view({ completed: true }), completedAt: NaN }, ctxAt()).doneOn, WORDS.completedUnknown, 'a hand-built view');
    assert.equal(cardModelAt({ ...view({ completed: true }), completedAt: '1700000000000' }, ctxAt()).doneOn, WORDS.completedUnknown, 'not a number');
  });

  test('doneOn: null for an active task, for a task that is not completed but has a stamp, and for an event (it shows Dismissed)', () => {
    assert.equal(m({}).doneOn, null);
    assert.equal(m({ completed: false, completedAt: dec2 }).doneOn, null);
    assert.equal(cardModelAt(ev({ completed: true, completedAt: dec2 }), ctxAt()).doneOn, null);
    assert.equal(cardModelAt(ev({}), ctxAt()).doneOn, null);
  });

  test('created: only with showCreated true; the year rule; unknown for no stamp; events too', () => {
    const c = at(2026, 11, 28, 12);
    assert.equal(m({ createdAt: c }, { showCreated: true }).created, 'created Nov 28');
    assert.equal(m({ createdAt: at(2025, 10, 5, 12) }, { showCreated: true }).created, 'created Oct 5, 2025');
    assert.equal(m({}, { showCreated: true }).created, WORDS.createdUnknown);
    assert.equal(m({ createdAt: 8.64e15 + 1 }, { showCreated: true }).created, WORDS.createdUnknown);
    assert.equal(cardModelAt(ev({ createdAt: c }), ctxAt({ showCreated: true })).created, 'created Nov 28', 'the created line shows on events too');
    assert.equal(m({ completed: true, createdAt: c }, { showCreated: true }).created, 'created Nov 28');
    for (const off of [false, undefined, null, 'yes', 1, 0, {}]) assert.equal(m({ createdAt: c }, { showCreated: off }).created, null, String(off));
    assert.equal(m({ createdAt: c }).created, null);
  });

  test('bell: a showing, dated item with lead times has the count and the texts in stored order', () => {
    const b = m({ due: '2026-12-24', reminders: [1440, 60, 60] }).bell;
    assert.deepEqual({ ...b }, { count: 2, text: 'Reminders: 1 hour before, 1 day before' });
    assert.equal(Object.isFrozen(b), true);
    assert.deepEqual({ ...m({ due: '2026-12-24', reminders: [0] }).bell }, { count: 1, text: 'Reminders: At the time' });
    assert.deepEqual({ ...m({ due: '2026-12-25', reminders: [5, 60, 1440, 2880] }).bell }, { count: 4, text: 'Reminders: 5 minutes before, 1 hour before, 1 day before, 2 days before' });
    assert.deepEqual({ ...cardModelAt(ev({ reminders: [60] }), ctxAt()).bell }, { count: 1, text: 'Reminders: 1 hour before' });
  });

  test('bell: none for a completed task, a dismissed or past event, an undated item or an empty list', () => {
    assert.equal(m({ due: '2026-12-24', reminders: [60], completed: true }).bell, null);
    assert.equal(cardModelAt(ev({ reminders: [60], completed: true }), ctxAt()).bell, null, 'dismissed');
    assert.equal(cardModelAt(ev({ reminders: [60], due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }), ctxAt()).bell, null, 'past');
    assert.equal(m({ due: '', reminders: [60] }).bell, null);
    assert.equal(cardModelAt(ev({ due: '', reminders: [60] }), ctxAt()).bell, null);
    assert.equal(m({ due: '2026-12-24', reminders: [] }).bell, null);
    assert.equal(m({ due: '2026-12-24' }).bell, null);
  });

  test('bell: an item the clock turns past loses its bell with nothing stored', () => {
    const e = ev({ reminders: [60], dueTime: '14:00', endTime: '16:00' });
    assert.notEqual(cardModelAt(e, ctxAt({ now: at(2026, 12, 19, 15, 59) })).bell, null);
    assert.equal(cardModelAt(e, ctxAt({ now: at(2026, 12, 19, 16, 0) })).bell, null);
  });

  test('FX11-8 bell: a raw view (not itemView\'s cleaned one) with non-numeric, negative, fractional or huge entries keeps only the valid leads; a non-array list has no bell', () => {
    const raw = (reminders) => cardModelAt({ ...view({ due: '2026-12-24' }), reminders }, ctxAt()).bell;
    assert.deepEqual({ ...raw(['<img>', { a: 1 }, -5, 1.5, 60, null, NaN, Infinity, 1e30]) }, { count: 1, text: 'Reminders: 1 hour before' });
    for (const bad of ['x', { length: 3 }, 60, null, undefined, [], ['<img>'], [-1], [1.5]]) assert.equal(raw(bad), null, JSON.stringify(bad) ?? String(bad));
    assert.equal(raw(['60', 60]).count, 1, 'a numeric string is not a lead');
  });

  test('held is true only for ctx.held === true', () => {
    assert.equal(m({}, { held: true }).held, true);
    for (const off of [false, undefined, null, 'true', 1]) assert.equal(m({}, { held: off }).held, false, String(off));
    assert.equal(m({}).held, false);
  });

  test('FX11-1: a held completed task keeps its pre-check layout: the Active due label and no doneOn; the end of the hold changes both', () => {
    const raw = { due: '2026-12-19', dueTime: '14:00', completed: true, completedAt: dec2 };
    const held = m(raw, { held: true });
    const open = m({ ...raw, completed: false });
    assert.deepEqual({ ...held.due }, { ...open.due }, 'the label is the open task\'s');
    assert.match(held.due.text, /^Today 2:00 PM • /);
    assert.equal(held.doneOn, null);
    assert.equal(held.completed, true, 'still checked');
    assert.equal(held.held, true);
    const ended = m(raw);
    assert.equal(ended.due.text, 'Dec 19, 2026 2:00 PM');
    assert.equal(ended.doneOn, 'completed Dec 2');
    assert.equal(sameModel(held, ended), false);
    assert.equal(m({ ...raw, due: '2026-12-31', dueTime: null }, { held: true }).due.text.startsWith('Dec 31, 2026 • '), true, 'an untimed, dated task');
    assert.equal(m({ completed: true, completedAt: dec2 }, { held: true }).due.text, WORDS.noDate, 'no date');
    // an event is never held, and a held flag on an open task changes nothing
    assert.equal(cardModelAt(ev({ completed: true, completedAt: dec2 }), ctxAt({ held: true })).due.state, 'none');
    assert.deepEqual({ ...m({ due: '2026-12-24' }, { held: true }).due }, { ...m({ due: '2026-12-24' }).due });
  });

  test('FX11-10: a held completed task keeps its bell for the hold (the Active bell, like its due label); the end of the hold, or no hold, drops it; an event or a past one is unchanged', () => {
    const raw = { due: '2026-12-24', reminders: [60, 1440], completed: true, completedAt: dec2 };
    const held = m(raw, { held: true });
    assert.deepEqual({ ...held.bell }, { count: 2, text: 'Reminders: 1 hour before, 1 day before' });
    assert.deepEqual({ ...held.bell }, { ...m({ ...raw, completed: false }).bell }, 'the open task\'s bell');
    assert.equal(Object.isFrozen(held.bell), true);
    assert.equal(m(raw).bell, null, 'the hold ended: a completed task has none');
    assert.equal(m({ ...raw, due: '' }, { held: true }).bell, null, 'no date, no bell');
    assert.equal(m({ ...raw, reminders: [] }, { held: true }).bell, null, 'no lead time, no bell');
    assert.equal(cardModelAt(ev({ reminders: [60], completed: true }), ctxAt({ held: true })).bell, null, 'a dismissed event is never held');
    assert.equal(sameModel(held, m(raw)), false, 'the end of the hold changes the model');
  });

  test('the model with the new fields stays frozen, and the three lines are plain strings', () => {
    const done = m({ completed: true, completedAt: dec2, due: '2026-12-24', reminders: [60] }, { showCreated: true });
    assert.equal(Object.isFrozen(done), true);
    assert.deepEqual([done.doneOn, done.created, done.bell, done.held], ['completed Dec 2', WORDS.createdUnknown, null, false]);
  });
});

describe('sameModel sees the new fields (v1.4.1, item 3)', () => {
  const rawOf = { due: '2026-12-24', reminders: [60], completed: false };
  const base = (raw = {}, extra = {}) => cardModelAt(view({ ...rawOf, ...raw }), ctxAt(extra));
  const dec2 = at(2026, 12, 2, 12);

  test('equal models are the same', () => {
    assert.equal(sameModel(base(), base()), true);
    assert.equal(sameModel(base({ completed: true, completedAt: dec2 }, { showCreated: true }), base({ completed: true, completedAt: dec2 }, { showCreated: true })), true);
  });

  test('a setting change alone (created), a classic complete (doneOn) and a hold\'s end (held) are each seen', () => {
    assert.equal(sameModel(base(), base({}, { showCreated: true })), false, 'created');
    assert.equal(sameModel(base({ createdAt: at(2026, 11, 28, 12) }, { showCreated: true }), base({ createdAt: at(2026, 11, 29, 12) }, { showCreated: true })), false, 'created text');
    assert.equal(sameModel(base({ completed: true, completedAt: dec2 }), base({ completed: true, completedAt: at(2026, 12, 3, 12) })), false, 'doneOn');
    assert.equal(sameModel(base({ completed: true, completedAt: dec2 }), base({ completed: true })), false, 'doneOn unknown');
    assert.equal(sameModel(base({ completed: true }), base({ completed: true }, { held: true })), false, 'held');
  });

  test('the bell by its count and its text, and by being there at all', () => {
    assert.equal(sameModel(base(), base({ reminders: [60, 1440] })), false, 'count');
    assert.equal(sameModel(base(), base({ reminders: [120] })), false, 'text with the same count');
    assert.equal(sameModel(base(), base({ reminders: [] })), false, 'present vs none');
    assert.equal(sameModel(base({ reminders: [] }), base()), false, 'none vs present');
    assert.equal(sameModel(base({ reminders: [] }), base({ reminders: [] })), true);
    const a = base();
    assert.equal(sameModel(a, { ...a, bell: { ...a.bell } }), true, 'by value, not identity');
  });

  test('every new field on its own, on a copy of a model', () => {
    const a = base({ completed: true, completedAt: dec2 }, { showCreated: true });
    for (const [field, value] of [['doneOn', 'completed Dec 3'], ['created', 'created Nov 1'], ['held', true]]) {
      assert.notEqual(a[field], value, field);
      assert.equal(sameModel(a, { ...a, [field]: value }), false, field);
    }
    const t = base();
    assert.equal(sameModel(t, { ...t, bell: { count: t.bell.count, text: 'other' } }), false, 'bell.text');
    assert.equal(sameModel(t, { ...t, bell: { count: 9, text: t.bell.text } }), false, 'bell.count');
  });

  test('the due label moves with the clock: a passed time alone changes the model', () => {
    const v = view({ due: '2026-12-19', dueTime: '14:00' });
    assert.equal(sameModel(cardModelAt(v, ctxAt({ now: at(2026, 12, 19, 13, 59) })), cardModelAt(v, ctxAt({ now: at(2026, 12, 19, 14, 0) }))), false);
  });
});

// ---------- v1.4.2 (item 4): the move controls, the insert line and the toasts of a move ----------
// Mutations (shown once in a scratch copy, never committed): `atTop` taken from `views` instead of `active`; `insert` true under a sort; a field left out of `sameModel`;
// `views.find` per card (the counting proxy); the first twin accepted (`dragReason`'s rule); `before` not cut at a non-string; the moves' toasts worded as `Moved`.

describe('the words of the move controls (v1.4.2, item 4)', () => {
  test('the exact strings', () => {
    assert.deepEqual([WORDS.moveTop, WORDS.swap], ['↑ Move to top', '⇄ Swap with…']);
    assert.deepEqual([WORDS.menuMoveTop, WORDS.menuMoveBottom, WORDS.menuSwap], ['Move to top', 'Move to bottom', 'Swap with…']);
    assert.equal(WORDS.moveTopLabel('x'), 'Move to top: x');
    assert.equal(WORDS.swapLabel('x'), 'Swap with… for x');
    assert.equal(WORDS.swapMenu('x'), 'Swap “x” with…');
    assert.equal(WORDS.swapHeading, 'Swap position with…');
    assert.equal(WORDS.swapHint(2, false), '#2');
    assert.equal(WORDS.swapHint(3, true), '#3 · event');
    assert.equal(WORDS.swapHint(4), '#4');
    assert.equal(WORDS.swapNotActive, "That item isn't active any more, so nothing was swapped.");
    assert.equal(WORDS.movedTop('x'), 'Moved “x” to the top');
    assert.equal(WORDS.movedBottom('x'), 'Moved “x” to the bottom');
    assert.equal(WORDS.swapped('a', 'b'), 'Swapped “a” and “b”');
    assert.equal(WORDS.moveInline, "This item's files aren't in storage yet, so it can't be moved.");
    assert.equal(WORDS.moveNoId, "This item can't be moved until it has been changed once here (complete it or set a color).");
    assert.equal(WORDS.moveRepeated, "This item shares its id with another one, so it can't be moved here.");
    assert.equal(WORDS.moveSearch, 'Clear the search to move items.');
    assert.equal(WORDS.moveFilter, 'Choose All types to move items.');
    assert.equal(WORDS.moveSort, 'Choose Manual order to move items.');
    assert.equal(WORDS.atTop, 'Already at the top.');
    assert.equal(WORDS.atBottom, 'Already at the bottom.');
    assert.equal(WORDS.swapAlone, "There's nothing to swap it with.");
    assert.equal(WORDS.insertHere, '＋ New task here');
    assert.equal(WORDS.insertLabel('x'), 'New task here: after x');
    assert.equal('moveBottom' in WORDS, false, 'only the action name stays');
    assert.equal('swapEvent' in WORDS, false);
  });

  test('every visible label is contained in its accessible name (WCAG 2.5.3), the glyph set aside; the menu items carry no glyph', () => {
    const bare = (text) => text.replace(/^[^\p{L}]+/u, '');
    assert.ok(WORDS.moveTopLabel('x').includes(bare(WORDS.moveTop)));
    assert.ok(WORDS.swapLabel('x').includes(bare(WORDS.swap)));
    assert.ok(WORDS.insertLabel('x').includes(bare(WORDS.insertHere)));
    for (const text of [WORDS.menuMoveTop, WORDS.menuMoveBottom, WORDS.menuSwap]) assert.match(text, /^\p{L}/u, text);
  });
});

describe('moveFacts (v1.4.2, item 4)', () => {
  const T = (n, raw = {}) => view({ id: `t_${n}`, ...raw }, n);
  const facts = (active, extra = {}) => moveFacts(active, extra.views ?? active, { state: READY, ...extra });
  const reasons = (e) => [e.topReason, e.bottomReason, e.swapReason];

  test('an ordinary list: the first can\'t go up, the last can\'t go down, the middle is free; every entry is frozen', () => {
    const a = [T(0), T(1), T(2)];
    const out = facts(a);
    assert.equal(Object.isFrozen(out), true);
    assert.equal(out.length, 3);
    assert.deepEqual(reasons(out[0]), [WORDS.atTop, null, null]);
    assert.deepEqual(reasons(out[1]), [null, null, null]);
    assert.deepEqual(reasons(out[2]), [null, WORDS.atBottom, null]);
    for (const e of out) {
      assert.equal(Object.isFrozen(e), true);
      assert.deepEqual(Object.keys(e), ['topReason', 'bottomReason', 'swapReason', 'insert']);
      assert.equal(e.insert, true);
    }
  });

  test('the first and the last are taken from `active`, not from `views`', () => {
    const all = [T(0, { completed: true }), T(1), T(2), T(3, { completed: true })];
    const active = [all[1], all[2]];
    const out = facts(active, { views: all });
    assert.deepEqual(reasons(out[0]), [WORDS.atTop, null, null]);
    assert.deepEqual(reasons(out[1]), [null, WORDS.atBottom, null]);
  });

  test('a held first entry (completed, in Active) is null and the next one is not atTop; likewise at the end', () => {
    const active = [T(0, { completed: true }), T(1), T(2), T(3, { completed: true })];
    const out = facts(active);
    assert.equal(out[0], null);
    assert.equal(out[3], null);
    assert.deepEqual(reasons(out[1]), [null, null, null]);
    assert.deepEqual(reasons(out[2]), [null, null, null]);
  });

  test('completed and past views are null; with `now`, an event that is over is past', () => {
    const over = ev({ due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }, 1);
    const upcoming = ev({ due: '2026-12-25' }, 2);
    assert.deepEqual(facts([T(0, { completed: true }), upcoming]).map((e) => e === null), [true, false]);
    assert.deepEqual(facts([over, upcoming], { now: NOW }).map((e) => e === null), [true, false]);
    assert.deepEqual(facts([over, upcoming]).map((e) => e === null), [false, false], 'without now the caller\'s section is taken as arranged');
    assert.deepEqual(facts([ev({ completed: true }, 1), upcoming], { now: NOW }).map((e) => e === null), [true, false], 'a dismissed event');
  });

  test('swapAlone: one live entry has nothing to swap with, even when the section holds held ones', () => {
    assert.deepEqual(reasons(facts([T(0)])[0]), [WORDS.atTop, WORDS.atBottom, WORDS.swapAlone]);
    const out = facts([T(0, { completed: true }), T(1), T(2, { completed: true })]);
    assert.equal(out[1].swapReason, WORDS.swapAlone);
    assert.equal(facts([T(0), T(1)])[0].swapReason, null);
  });

  test('the base reason, in order: the store\'s, the item\'s inline one (moveInline), no id, a repeated id, a query, a type, a sort', () => {
    const only = (view1, extra = {}) => facts([T(0), view1, T(2)], extra)[1];
    const sorted = { sort: 'title', query: ' a ', type: 'tasks' };
    // the store's reason beats everything
    for (const state of [{ phase: 'closed' }, { ...READY, readOnly: 'unreadable' }, { ...READY, pendingForeign: {} }]) {
      const e = only(noId({ holdsInline: true }, 1), { state, ...sorted });
      assert.deepEqual(reasons(e), [storeReason(state), storeReason(state), storeReason(state)]);
    }
    // inline: both inline reasons read moveInline; moving is its own
    const inlineView = T(1, { attachments: [{ name: 'a', dataURL: 'data:text/plain,x' }] });
    assert.equal(inlineView.holdsInline, true);
    assert.deepEqual(reasons(only(inlineView, sorted)), Array(3).fill(WORDS.moveInline));
    assert.deepEqual(reasons(only(noId({ attachments: [{ name: 'a', dataURL: 'data:text/plain,x' }] }, 1), sorted)), Array(3).fill(WORDS.moveInline));
    const moving = { ...READY, inline: { moving: true } };
    assert.deepEqual(reasons(only(inlineView, { state: moving, ...sorted })), Array(3).fill(WORDS.movingReason));
    // no id, before the repeated, query, type and sort
    assert.deepEqual(reasons(only(noId({}, 1), sorted)), Array(3).fill(WORDS.moveNoId));
    // a repeated id (here both views share it) before the query
    const twins = [T(0), T(1, { id: 't_0' }), T(2)];
    assert.deepEqual(reasons(facts(twins, sorted)[1]), Array(3).fill(WORDS.moveRepeated));
    // then the query, the type, the sort
    assert.deepEqual(reasons(only(T(1), sorted)), Array(3).fill(WORDS.moveSearch));
    assert.deepEqual(reasons(only(T(1), { type: 'tasks', sort: 'title' })), Array(3).fill(WORDS.moveFilter));
    assert.deepEqual(reasons(only(T(1), { sort: 'dueAsc' })), Array(3).fill(WORDS.moveSort));
    assert.deepEqual(reasons(only(T(1), { query: '   ' })), [null, null, null], 'a query of spaces is none');
  });

  test('a base reason wins over atTop, atBottom and swapAlone', () => {
    const out = facts([T(0)], { sort: 'title' });
    assert.deepEqual(reasons(out[0]), Array(3).fill(WORDS.moveSort));
  });

  test('BOTH twins of a repeated id get moveRepeated (dragReason lets the first one drag)', () => {
    const a = T(0, { id: 't_x' });
    const b = T(1, { id: 't_x' });
    const views = [a, T(2), b];
    const out = facts([a, views[1], b], { views });
    assert.equal(out[0].topReason, WORDS.moveRepeated);
    assert.equal(out[2].bottomReason, WORDS.moveRepeated);
    assert.equal(out[0].swapReason, WORDS.moveRepeated);
    assert.equal(out[2].swapReason, WORDS.moveRepeated);
    assert.equal(dragReason(a, { views, state: READY }), null, 'the drag is unchanged: the first twin drags');
    assert.deepEqual([out[0].insert, out[2].insert, out[1].insert], [false, false, true]);
  });

  test('a twin outside the arranged section (completed, or filtered out of Active) still makes the id repeated', () => {
    const a = T(0, { id: 't_x' });
    const done = T(1, { id: 't_x', completed: true });
    assert.equal(facts([a, T(2)], { views: [a, done, T(2)] })[0].topReason, WORDS.moveRepeated);
  });

  test('insert: Manual order, no search, All types, a unique string id; blocked or inline views keep it', () => {
    const a = [T(0), T(1), noId({}, 2), T(3, { id: 't_0' })];
    assert.deepEqual(facts(a).map((e) => e.insert), [false, true, false, false], 'a twin of t_0 and the id-less one have none');
    assert.equal(facts([T(0)], { query: 'x' })[0].insert, false);
    assert.equal(facts([T(0)], { type: 'events' })[0].insert, false);
    assert.equal(facts([T(0)], { sort: 'dueAsc' })[0].insert, false);
    assert.equal(facts([T(0)], { sort: 'title' })[0].insert, false);
    assert.equal(facts([T(0)], { query: '  ' })[0].insert, true);
    assert.equal(facts([T(0)], { state: { phase: 'closed' } })[0].insert, true, 'the store is the handler\'s check');
    const inlineView = T(0, { attachments: [{ name: 'a', dataURL: 'data:text/plain,x' }] });
    assert.equal(facts([inlineView])[0].insert, true);
    assert.equal(facts([inlineView], { state: { ...READY, inline: { moving: true } } })[0].insert, true);
  });

  test('1,000 views are counted in linear time: a counting proxy sees each view read a constant number of times', () => {
    const list = Array.from({ length: 1000 }, (_, i) => T(i));
    let reads = 0;
    const counted = new Proxy(list, { get(target, key, receiver) { if (typeof key === 'string' && /^\d+$/.test(key)) reads++; return Reflect.get(target, key, receiver); } });
    const out = moveFacts(list, counted, { state: READY });
    assert.equal(out.length, 1000);
    assert.ok(reads <= 2 * list.length, `reads: ${reads}`);
  });

  test('a bad argument is a TypeError naming moveFacts', () => {
    assert.throws(() => moveFacts(null, [], { state: READY }), /^TypeError: moveFacts: /);
    assert.throws(() => moveFacts([], null, { state: READY }), /^TypeError: moveFacts: /);
    assert.throws(() => moveFacts([], [], {}), /^TypeError: moveFacts: /);
    assert.throws(() => moveFacts([], [], { state: READY, now: 'x' }), /^TypeError: moveFacts: /);
  });
});

describe('insertPlace (v1.4.2, item 4)', () => {
  const ids = (n) => Array.from({ length: n }, (_, i) => `t_${i}`);

  test('a slot in the middle: after is the ids before it nearest first, before the ids from it on', () => {
    const p = insertPlace(['a', 'b', 'c', 'd'], 2);
    assert.deepEqual([...p.after], ['b', 'a']);
    assert.deepEqual([...p.before], ['c', 'd']);
    assert.equal(Object.isFrozen(p), true);
    assert.equal(Object.isFrozen(p.before), true);
    assert.equal(Object.isFrozen(p.after), true);
  });

  test('the ends: slot 0 has no after, the count has no before; an empty list has neither', () => {
    assert.deepEqual([[...insertPlace(['a', 'b'], 0).before], [...insertPlace(['a', 'b'], 0).after]], [['a', 'b'], []]);
    assert.deepEqual([[...insertPlace(['a', 'b'], 2).before], [...insertPlace(['a', 'b'], 2).after]], [[], ['b', 'a']]);
    assert.deepEqual([[...insertPlace([], 0).before], [...insertPlace([], 0).after]], [[], []]);
  });

  test('before stops at the first entry that is not a string (an id-less or repeated card), after skips them like a drop\'s', () => {
    const p = insertPlace(['a', 'b', null, 'd', 'e'], 1);
    assert.deepEqual([...p.before], ['b'], 'cut at the null');
    assert.deepEqual([...p.after], ['a']);
    assert.deepEqual([...insertPlace(['a', null, 'c'], 1).before], [], 'the next card can\'t be named: only after is left');
    assert.deepEqual([...insertPlace(['a', null, 'c'], 1).after], ['a']);
    assert.deepEqual([...insertPlace(['a', null, 'c', 'd'], 3).after], ['c', 'a'], 'after skips the null');
    assert.deepEqual([...insertPlace([undefined, 3, 'x'], 0).before], [], 'any non-string stops it');
  });

  test('each list holds at most PLACE_IDS_MAX (50) ids, the nearest', () => {
    const p = insertPlace(ids(200), 100);
    assert.equal(p.before.length, 50);
    assert.equal(p.after.length, 50);
    assert.deepEqual([p.before[0], p.before[49]], ['t_100', 't_149']);
    assert.deepEqual([p.after[0], p.after[49]], ['t_99', 't_50']);
  });

  test('a bad ids or slot is a TypeError naming insertPlace', () => {
    for (const [i, s] of [['a', 0], [null, 0], [[], -1], [['a'], 2], [['a'], 0.5], [['a'], '0'], [['a'], NaN]]) assert.throws(() => insertPlace(i, s), /^TypeError: insertPlace: /, String(s));
  });
});

describe('cardModel and sameModel: the move facts (v1.4.2, item 4)', () => {
  const entry = { topReason: 'up', bottomReason: 'down', swapReason: 'alone', insert: true };
  const m = (move) => cardModelAt(view({ id: 't_1', title: 'A' }), { key: 'k', today: TODAY, now: NOW, ...(move === undefined ? {} : { move }) });

  test('the five fields come from ctx.move; null or absent is a card with no move controls and no line', () => {
    const on = m(entry);
    assert.deepEqual([on.canMove, on.topReason, on.bottomReason, on.swapReason, on.insert], [true, 'up', 'down', 'alone', true]);
    const free = m({ topReason: null, bottomReason: null, swapReason: null, insert: false });
    assert.deepEqual([free.canMove, free.topReason, free.bottomReason, free.swapReason, free.insert], [true, null, null, null, false]);
    for (const none of [undefined, null]) {
      const off = m(none);
      assert.deepEqual([off.canMove, off.topReason, off.bottomReason, off.swapReason, off.insert], [false, null, null, null, false]);
    }
  });

  test('sameModel sees each of the five on its own', () => {
    const base = m({ topReason: null, bottomReason: null, swapReason: null, insert: false });
    assert.equal(sameModel(base, m({ topReason: null, bottomReason: null, swapReason: null, insert: false })), true);
    assert.equal(sameModel(base, m(null)), false, 'canMove');
    assert.equal(sameModel(base, m({ topReason: 'x', bottomReason: null, swapReason: null, insert: false })), false, 'topReason: a move that changes which card is first');
    assert.equal(sameModel(base, m({ topReason: null, bottomReason: 'x', swapReason: null, insert: false })), false, 'bottomReason');
    assert.equal(sameModel(base, m({ topReason: null, bottomReason: null, swapReason: 'x', insert: false })), false, 'swapReason');
    assert.equal(sameModel(base, m({ topReason: null, bottomReason: null, swapReason: null, insert: true })), false, 'insert');
    for (const field of ['canMove', 'topReason', 'bottomReason', 'swapReason', 'insert']) {
      const a = m(entry);
      assert.equal(sameModel(a, { ...a, [field]: field === 'canMove' || field === 'insert' ? !a[field] : 'other' }), false, field);
    }
  });

  test('moveFacts feeds cardModel: the entry of a real list', () => {
    const a = [view({ id: 't_a' }, 0), view({ id: 't_b' }, 1)];
    const out = moveFacts(a, a, { state: READY });
    const first = cardModelAt(a[0], { key: 'a', today: TODAY, now: NOW, move: out[0] });
    assert.deepEqual([first.canMove, first.topReason, first.bottomReason, first.insert], [true, WORDS.atTop, null, true]);
  });
});

describe('resultText: the keyboard reorder\'s toasts (v1.4.2, item 4)', () => {
  const shown = (action, result, title = 't', other) => {
    const out = resultText(action, result, title, other);
    return out === null ? null : { text: out.text, kind: out.kind, undo: out.undo };
  };
  const written = { status: 'written', ctx: {} };

  test('ACTIONS gains moveTop, moveBottom, swap and undoSwap; the old names stay', () => {
    for (const name of ['moveTop', 'moveBottom', 'swap', 'undoSwap', 'move', 'undoMoves']) assert.ok(ACTIONS.includes(name), name);
  });

  test('a written moveTop, moveBottom and swap say what happened, with Undo; the drop\'s move still says Moved', () => {
    assert.deepEqual(shown('moveTop', written, 'Alpha'), { text: 'Moved “Alpha” to the top', kind: 'info', undo: true });
    assert.deepEqual(shown('moveBottom', written, 'Alpha'), { text: 'Moved “Alpha” to the bottom', kind: 'info', undo: true });
    assert.deepEqual(shown('swap', written, 'Alpha', 'Bravo'), { text: 'Swapped “Alpha” and “Bravo”', kind: 'info', undo: true });
    assert.deepEqual(shown('move', written, 'Alpha'), { text: WORDS.moved, kind: 'info', undo: true });
  });

  test('titles are shortened to 40 code points; an absent or empty other (or title) reads (Untitled)', () => {
    const long = 'x'.repeat(60);
    assert.equal(shown('swap', written, long, long).text, `Swapped “${shortTitle(long)}” and “${shortTitle(long)}”`);
    assert.equal(shown('moveTop', written, long).text, `Moved “${shortTitle(long)}” to the top`);
    assert.equal(shown('swap', written, 'A').text, 'Swapped “A” and “(Untitled)”');
    assert.equal(shown('swap', written, 'A', '').text, 'Swapped “A” and “(Untitled)”');
    assert.equal(shown('swap', written, '', 'B').text, 'Swapped “(Untitled)” and “B”');
    assert.equal(shown('moveBottom', written, null).text, 'Moved “(Untitled)” to the bottom');
  });

  test('a noop says nothing; missing is the missing error', () => {
    for (const action of ['moveTop', 'moveBottom', 'swap']) {
      assert.equal(shown(action, { status: 'noop', ctx: {} }), null, action);
      assert.deepEqual(shown(action, { status: 'missing', ctx: {} }), { text: WORDS.missing, kind: 'error', undo: false }, action);
    }
  });

  // Changes on purpose in v1.5.2 (item 2): a move to another day (`reschedule`) is a move action too.
  test('a refused inline says moveInline for the move actions and the old text for every other action', () => {
    const inline = { status: 'refused', reason: 'inline', ids: ['a'], ctx: {} };
    const moves = ['move', 'moveTop', 'moveBottom', 'swap', 'reschedule'];
    for (const action of moves) assert.deepEqual(shown(action, inline), { text: WORDS.moveInline, kind: 'error', undo: false }, action);
    for (const action of ACTIONS.filter((a) => !moves.includes(a))) assert.equal(shown(action, inline).text, WORDS.inline, action);
  });

  test('a refused repeated says moveRepeated, for every action', () => {
    for (const action of ACTIONS) assert.deepEqual(shown(action, { status: 'refused', reason: 'repeated', ids: ['a'], ctx: {} }), { text: WORDS.moveRepeated, kind: 'error', undo: false }, action);
  });

  test('the other refusals and failures read as for every action', () => {
    for (const action of ['moveTop', 'moveBottom', 'swap']) {
      assert.equal(shown(action, { status: 'refused', reason: 'read-only', why: 'unreadable', ctx: {} }).text, WORDS.readOnly.unreadable, action);
      assert.equal(shown(action, { status: 'refused', reason: 'closed', ctx: {} }).text, WORDS.reload, action);
      assert.equal(shown(action, { status: 'failed', cause: 'full', ctx: {} }).text, WORDS.full, action);
    }
  });

  test('undoSwap follows undoMoves\' rows, row by row', () => {
    const rows = [
      [{ status: 'written', moved: ['a', 'b'], skipped: [], missing: [] }, null],
      [{ status: 'written', moved: ['a'], skipped: ['b'], missing: [] }, { text: WORDS.undoSome, kind: 'info', undo: false }],
      [{ status: 'written', moved: ['a'], skipped: [], missing: ['b'] }, { text: WORDS.undoSome, kind: 'info', undo: false }],
      [{ status: 'noop', moved: [], skipped: ['a'], missing: [] }, { text: WORDS.inline, kind: 'error', undo: false }],
      [{ status: 'noop', moved: [], skipped: [], missing: ['a'] }, { text: WORDS.undoMissing, kind: 'error', undo: false }],
      [{ status: 'noop', moved: [], skipped: [], missing: [] }, null],
    ];
    for (const [result, expected] of rows) {
      assert.deepEqual(shown('undoSwap', result), expected, JSON.stringify(result));
      assert.deepEqual(shown('undoSwap', result), shown('undoMoves', result), `the same as undoMoves: ${JSON.stringify(result)}`);
    }
    assert.equal(resultText('undoSwap', { status: 'written', moved: ['a'], skipped: ['b'], missing: [] }, 't').undo, false);
    assert.equal(shown('undoSwap', { status: 'refused', reason: 'read-only', why: 'unreadable', ctx: {} }).text, WORDS.readOnly.unreadable);
    assert.equal(shown('undoSwap', { status: 'failed', cause: 'full', ctx: {} }).text, WORDS.full);
  });

  test('the old actions are as before when `other` is passed', () => {
    assert.equal(shown('complete', written, 'A', 'B').text, 'Completed “A”');
    assert.equal(shown('move', written, 'A', 'B').text, WORDS.moved);
  });
});

// ---------- v1.4.3 (item 6): select mode and the bulk bar ----------

describe('the words of select mode and the bulk bar (v1.4.3, item 6)', () => {
  test('the exact strings', () => {
    assert.deepEqual([WORDS.selectButton, WORDS.selectLabel, WORDS.menuSelect, WORDS.menuSelectExit, WORDS.menuSelectHint], ['☑ Select', 'Select items', 'Select items', 'Exit select mode', 'multi-select']);
    assert.equal(WORDS.selectBox('x'), 'Select x');
    assert.equal(WORDS.selectNoId, "This item can't be selected until it has been changed once here (complete it or set a color).");
    assert.equal(WORDS.selectRepeated, "This item shares its id with another one, so it can't be selected here.");
    assert.equal(WORDS.selectedCount(0), '0 selected');
    assert.equal(WORDS.selectedCount(12), '12 selected');
    assert.deepEqual([WORDS.bulkComplete, WORDS.bulkMove, WORDS.bulkColor, WORDS.bulkDelete, WORDS.bulkCancel], ['✓ Complete', 'Move ▾', '● Set color ▾', 'Delete', 'Cancel']);
    assert.deepEqual([WORDS.bulkCompleteLabel, WORDS.bulkMoveLabel, WORDS.bulkColorLabel, WORDS.bulkDeleteLabel, WORDS.bulkCancelLabel],
      ['Complete selected tasks', 'Move selected items', 'Set color for selected items', 'Delete selected items', 'Cancel select mode']);
    assert.equal(WORDS.bulkEventsNote, 'Complete leaves events alone.');
    assert.equal(WORDS.selectFirst, 'Select at least one item first.');
    assert.equal(WORDS.bulkOnlyEvents, 'Only events are selected, and Complete leaves events alone.');
    assert.equal(WORDS.bulkMoveMenu(1), 'Move 1 selected item');
    assert.equal(WORDS.bulkMoveMenu(3), 'Move 3 selected items');
    assert.deepEqual([WORDS.bulkToTop, WORDS.bulkToBottom], ['To top', 'To bottom of Active']);
    assert.equal(WORDS.bulkColorMenu(1), 'Set color for 1 item');
    assert.equal(WORDS.bulkColorMenu(4), 'Set color for 4 items');
    assert.equal(WORDS.bulkDeleteTitle(1), 'Delete 1 selected item?');
    assert.equal(WORDS.bulkDeleteTitle(3), 'Delete 3 selected items?');
    assert.equal(WORDS.bulkOnlyInline, "Only items whose files aren't in storage yet are selected: delete those one at a time.");
    assert.equal(WORDS.bulkNoneActive, 'Only completed or past items are selected, and Move works in Active.');
    assert.equal(WORDS.bulkNoneLeft, 'Nothing was changed: no selected item is shown any more.');
    assert.deepEqual([WORDS.bulkDeleteConfirm, WORDS.bulkDeleteCancel], ['Delete', 'Keep']);
    assert.equal(WORDS.bulkUndoNone, 'Nothing was undone: the items were changed or deleted in another tab.');
    assert.equal(WORDS.bulkUndoBack, 'Nothing to undo: the items are already back.');
  });

  test('the delete question names the skip sentence only when k is more than 0, and says item for 1', () => {
    const base = 'They leave the list now; Undo in the next message brings them back.';
    assert.equal(WORDS.bulkDeleteText(0), base);
    assert.equal(WORDS.bulkDeleteText(1), `${base} 1 item whose files aren't in storage yet stays: delete those one at a time.`);
    assert.equal(WORDS.bulkDeleteText(2), `${base} 2 items whose files aren't in storage yet stay: delete those one at a time.`);
  });

  test('the toast words of each lead and class', () => {
    assert.deepEqual([WORDS.bulkCompleted(4), WORDS.bulkDeleted(2), WORDS.bulkMovedTop(3), WORDS.bulkMovedBottom(1)], ['4 completed', '2 deleted', '3 moved to the top', '1 moved to the bottom']);
    assert.deepEqual([WORDS.bulkColored(1), WORDS.bulkColored(2)], ['Color set for 1 item', 'Color set for 2 items']);
    assert.equal(WORDS.bulkSkippedInline(1), '1 skipped: files not in storage yet');
    assert.deepEqual([WORDS.bulkEventsLeft(1), WORDS.bulkEventsLeft(2)], ['1 event left alone', '2 events left alone']);
    assert.deepEqual([WORDS.bulkNotActive(2), WORDS.bulkAlreadyCompleted(1), WORDS.bulkAlreadyColor(3), WORDS.bulkSkippedShared(2), WORDS.bulkGone(1)],
      ['2 not active', '1 already completed', '3 already that color', '2 skipped: shared id', '1 deleted in another tab']);
  });

  test('every visible label is contained in its accessible name (WCAG 2.5.3), the glyph set aside', () => {
    const bare = (text) => text.replace(/^[^\p{L}]+/u, '').replace(/[^\p{L}]+$/u, '');
    for (const [label, name] of [[WORDS.selectButton, WORDS.selectLabel], [WORDS.bulkComplete, WORDS.bulkCompleteLabel], [WORDS.bulkMove, WORDS.bulkMoveLabel],
      [WORDS.bulkColor, WORDS.bulkColorLabel], [WORDS.bulkDelete, WORDS.bulkDeleteLabel], [WORDS.bulkCancel, WORDS.bulkCancelLabel]]) {
      assert.ok(name.includes(bare(label)), `${label} in ${name}`);
    }
    for (const text of [WORDS.menuSelect, WORDS.menuSelectExit, WORDS.bulkToTop, WORDS.bulkToBottom]) assert.match(text, /^\p{L}/u, text);
  });
});

describe('selectReason (v1.4.3, item 6)', () => {
  const counts = (...ids) => new Map(ids.map(([id, n]) => [id, n]));

  test('no string id, either twin, or unique', () => {
    assert.equal(selectReason(noId({}), counts()), WORDS.selectNoId);
    assert.equal(selectReason(view({ id: 't_a' }, 0), counts(['t_a', 2])), WORDS.selectRepeated, 'the first twin');
    assert.equal(selectReason(view({ id: 't_a' }, 1), counts(['t_a', 2])), WORDS.selectRepeated, 'the second twin');
    assert.equal(selectReason(view({ id: 't_a' }, 0), counts(['t_a', 1])), null);
    assert.equal(selectReason(view({ id: 't_a' }, 0), counts()), null, 'an id the Map does not know is not a repeat');
  });

  test('a non-string id, an empty id and a view that holds inline data', () => {
    assert.equal(selectReason({ id: 7 }, counts()), WORDS.selectNoId);
    assert.equal(selectReason({ id: '' }, counts()), WORDS.selectNoId);
    assert.equal(selectReason({ id: 't_a', holdsInline: true }, counts(['t_a', 1])), null, 'inline cards are selectable: the actions skip them');
  });

  test('a caller\'s mistake is a TypeError naming the function', () => {
    for (const bad of [null, undefined, 'x', 5]) assert.throws(() => selectReason(bad, new Map()), (e) => e instanceof TypeError && /^selectReason: /.test(e.message));
    for (const bad of [null, undefined, {}, [], [['t_a', 1]]]) assert.throws(() => selectReason({ id: 't_a' }, bad), (e) => e instanceof TypeError && /^selectReason: /.test(e.message));
  });
});

describe('selectRange (v1.4.3, item 6)', () => {
  const ids = ['a', null, 'c', 'd', null, 'f'];

  test('both directions, inclusive, in the section\'s order, the null cards left out', () => {
    assert.deepEqual(selectRange(ids, 'a', 'd'), ['a', 'c', 'd']);
    assert.deepEqual(selectRange(ids, 'd', 'a'), ['a', 'c', 'd'], 'backwards is the same set in section order, not click order');
    assert.deepEqual(selectRange(ids, 'c', 'f'), ['c', 'd', 'f']);
    assert.deepEqual(selectRange(ids, 'c', 'c'), ['c']);
    assert.deepEqual(selectRange(ids, 'f', 'a'), ['a', 'c', 'd', 'f']);
  });

  test('an anchor or target that is absent, null or not a string is []', () => {
    assert.deepEqual(selectRange(ids, 'zz', 'c'), []);
    assert.deepEqual(selectRange(ids, 'c', 'zz'), []);
    assert.deepEqual(selectRange(ids, null, 'c'), [], 'a null anchor does not match a null card');
    assert.deepEqual(selectRange(ids, 'c', null), []);
    assert.deepEqual(selectRange(ids, undefined, 'c'), []);
    assert.deepEqual(selectRange([], 'a', 'a'), []);
  });

  test('the result is a new array and activeIds is not changed; a non-array is a TypeError', () => {
    const copy = [...ids];
    const out = selectRange(ids, 'a', 'f');
    assert.notEqual(out, ids);
    assert.deepEqual(ids, copy);
    for (const bad of [null, undefined, 'abc', {}]) assert.throws(() => selectRange(bad, 'a', 'b'), (e) => e instanceof TypeError && /^selectRange: /.test(e.message));
  });
});

describe('cardModel and sameModel: the select fields (v1.4.3, item 6)', () => {
  const m = (select) => cardModelAt(view({ id: 't_1', title: 'A' }), { key: 'k', today: TODAY, now: NOW, ...(select === undefined ? {} : { select }) });

  test('absent, null or off is a card at rest; on gives the three fields', () => {
    for (const none of [undefined, null]) {
      const off = m(none);
      assert.deepEqual([off.selecting, off.selected, off.selectReason], [false, false, null]);
    }
    const idle = m({ on: false, selected: false, reason: null });
    assert.deepEqual([idle.selecting, idle.selected, idle.selectReason], [false, false, null]);
    const on = m({ on: true, selected: false, reason: null });
    assert.deepEqual([on.selecting, on.selected, on.selectReason], [true, false, null]);
    const picked = m({ on: true, selected: true, reason: null });
    assert.deepEqual([picked.selecting, picked.selected, picked.selectReason], [true, true, null]);
    const blocked = m({ on: true, selected: false, reason: WORDS.selectNoId });
    assert.deepEqual([blocked.selecting, blocked.selected, blocked.selectReason], [true, false, WORDS.selectNoId]);
  });

  test('selected needs select mode on; a reason that is not a string is null; a select that is not an object is a TypeError', () => {
    assert.equal(m({ on: false, selected: true }).selected, false);
    assert.equal(m({ on: true, selected: 'yes' }).selected, false, 'only true selects');
    assert.equal(m({ on: true, reason: 5 }).selectReason, null);
    assert.equal(m({ reason: WORDS.selectRepeated }).selectReason, WORDS.selectRepeated, 'the reason is the card\'s own: shown whatever the mode');
    for (const bad of ['x', 5, true]) assert.throws(() => m(bad), (e) => e instanceof TypeError && /^cardModel: /.test(e.message));
  });

  test('sameModel sees each of the three on its own (a toggle must reach updateCard)', () => {
    const base = m({ on: true, selected: false, reason: null });
    assert.equal(sameModel(base, m({ on: true, selected: false, reason: null })), true);
    assert.equal(sameModel(base, m({ on: false, selected: false, reason: null })), false, 'selecting');
    assert.equal(sameModel(base, m({ on: true, selected: true, reason: null })), false, 'selected');
    assert.equal(sameModel(base, m({ on: true, selected: false, reason: WORDS.selectNoId })), false, 'selectReason');
    for (const [field, other] of [['selecting', false], ['selected', true], ['selectReason', 'other']]) {
      assert.equal(sameModel(base, { ...base, [field]: other }), false, field);
    }
  });

  test('selectReason feeds cardModel: the entry of a real list', () => {
    const a = [view({ id: 't_a' }, 0), noId({}, 1), view({ id: 't_a' }, 2)];
    const counts = new Map([['t_a', 2]]);
    const out = a.map((v) => cardModelAt(v, { key: 'k', today: TODAY, now: NOW, select: { on: true, selected: false, reason: selectReason(v, counts) } }).selectReason);
    assert.deepEqual(out, [WORDS.selectRepeated, WORDS.selectNoId, WORDS.selectRepeated]);
  });
});

describe('bulkReasons (v1.4.3, item 6)', () => {
  const facts = (over = {}) => ({ count: 3, events: 1, tasks: 2, inline: 0, live: 3, storeReason: null, query: '', sort: 'manual', type: 'all', ...over });
  const all = (r) => [r.complete, r.move, r.color, r.delete];

  test('nothing refuses a healthy selection', () => {
    assert.deepEqual(all(bulkReasons(facts())), [null, null, null, null]);
    assert.ok(Object.isFrozen(bulkReasons(facts())));
    assert.deepEqual(Object.keys(bulkReasons(facts())), ['complete', 'move', 'color', 'delete']);
  });

  test('the store\'s reason is first, for all four, even with nothing selected', () => {
    assert.deepEqual(all(bulkReasons(facts({ storeReason: WORDS.reload }))), [WORDS.reload, WORDS.reload, WORDS.reload, WORDS.reload]);
    assert.deepEqual(all(bulkReasons(facts({ storeReason: WORDS.foreign, count: 0, events: 0, tasks: 0, live: 0, query: 'x', sort: 'title' }))), Array(4).fill(WORDS.foreign));
  });

  test('selectFirst for every button when nothing is selected, before the specific reasons', () => {
    const none = bulkReasons(facts({ count: 0, events: 0, tasks: 0, inline: 0, live: 0, query: 'x', type: 'event', sort: 'title' }));
    assert.deepEqual(all(none), Array(4).fill(WORDS.selectFirst));
  });

  test('Complete: only events selected', () => {
    const r = bulkReasons(facts({ count: 2, events: 2, tasks: 0, live: 2 }));
    assert.equal(r.complete, WORDS.bulkOnlyEvents);
    assert.deepEqual([r.move, r.color, r.delete], [null, null, null]);
    assert.equal(bulkReasons(facts({ count: 2, events: 1, tasks: 1 })).complete, null, 'one task is enough');
  });

  test('Move: the search, the filter and the sort in v1.4.2\'s order, then no live item', () => {
    assert.equal(bulkReasons(facts({ query: 'x' })).move, WORDS.moveSearch);
    assert.equal(bulkReasons(facts({ query: '   ' })).move, null, 'a blank query is no search');
    assert.equal(bulkReasons(facts({ type: 'task' })).move, WORDS.moveFilter);
    assert.equal(bulkReasons(facts({ sort: 'dueAsc' })).move, WORDS.moveSort);
    assert.equal(bulkReasons(facts({ query: 'x', type: 'event', sort: 'title' })).move, WORDS.moveSearch);
    assert.equal(bulkReasons(facts({ type: 'event', sort: 'title' })).move, WORDS.moveFilter);
    assert.equal(bulkReasons(facts({ live: 0 })).move, WORDS.bulkNoneActive);
    assert.equal(bulkReasons(facts({ live: 0, sort: 'title' })).move, WORDS.moveSort, 'the list\'s reasons come before "none active"');
    assert.equal(bulkReasons(facts({ live: 1 })).move, null);
    // the other three buttons don't care
    assert.deepEqual([bulkReasons(facts({ query: 'x', sort: 'title', type: 'event' })).complete, bulkReasons(facts({ query: 'x', sort: 'title', type: 'event' })).color,
      bulkReasons(facts({ query: 'x', sort: 'title', type: 'event' })).delete], [null, null, null]);
  });

  test('Delete: refused only when every selected item is inline', () => {
    assert.equal(bulkReasons(facts({ count: 2, inline: 2, tasks: 2, events: 0 })).delete, WORDS.bulkOnlyInline);
    assert.equal(bulkReasons(facts({ count: 2, inline: 1, tasks: 2, events: 0 })).delete, null);
    assert.equal(bulkReasons(facts({ count: 2, inline: 2, tasks: 2, events: 0 })).color, null, 'Set color skips inline items too, and says so in its toast');
  });

  test('a facts object that is wrong is a TypeError naming the function and the field', () => {
    for (const bad of [null, undefined, 'x', 5]) assert.throws(() => bulkReasons(bad), (e) => e instanceof TypeError && /^bulkReasons: /.test(e.message));
    for (const field of ['count', 'events', 'tasks', 'inline', 'live']) {
      for (const bad of [-1, 1.5, '2', NaN, undefined, null]) {
        assert.throws(() => bulkReasons(facts({ [field]: bad })), (e) => e instanceof TypeError && e.message.startsWith('bulkReasons: ') && e.message.includes(field), `${field} ${String(bad)}`);
      }
    }
    assert.throws(() => bulkReasons(facts({ storeReason: 5 })), (e) => e instanceof TypeError && /storeReason/.test(e.message));
  });
});

describe('bulkText (v1.4.3, item 6)', () => {
  const text = (action, result) => {
    const out = bulkText(action, result);
    return { text: out.text, kind: out.kind, undo: out.undo };
  };
  const wrote = (n) => Array.from({ length: n }, (_, i) => ({ status: 'written', id: `t_${i}`, before: {}, after: {} }));
  const upd = (over = {}) => ({ status: 'written', results: wrote(1), unchanged: [], skipped: [], events: [], shared: [], missing: [], ...over });

  test('BULK_ACTIONS is the five, frozen', () => {
    assert.deepEqual([...BULK_ACTIONS], ['bulkComplete', 'bulkColor', 'bulkTop', 'bulkBottom', 'bulkDelete']);
    assert.ok(Object.isFrozen(BULK_ACTIONS));
    assert.ok(Object.isFrozen(bulkText('bulkComplete', upd())));
  });

  test('the roadmap\'s sentence, exactly', () => {
    assert.deepEqual(text('bulkComplete', upd({ results: wrote(4), skipped: ['i1'] })), { text: '4 completed, 1 skipped: files not in storage yet', kind: 'info', undo: true });
  });

  test('every action\'s lead, singular and plural', () => {
    assert.equal(text('bulkComplete', upd({ results: wrote(1) })).text, '1 completed');
    assert.equal(text('bulkColor', upd({ results: wrote(1) })).text, 'Color set for 1 item');
    assert.equal(text('bulkColor', upd({ results: wrote(2) })).text, 'Color set for 2 items');
    assert.equal(text('bulkTop', { status: 'written', results: wrote(3), skipped: [], inactive: [], shared: [], missing: [] }).text, '3 moved to the top');
    assert.equal(text('bulkBottom', { status: 'written', results: wrote(3), skipped: [], inactive: [], shared: [], missing: [] }).text, '3 moved to the bottom');
    assert.equal(text('bulkDelete', { status: 'written', removed: wrote(2), skipped: [], shared: [], missing: [] }).text, '2 deleted');
  });

  test('a written result has Undo', () => {
    for (const [action, result] of [['bulkComplete', upd()], ['bulkColor', upd()], ['bulkTop', { status: 'written', results: wrote(1) }],
      ['bulkBottom', { status: 'written', results: wrote(1) }], ['bulkDelete', { status: 'written', removed: wrote(1) }]]) {
      assert.deepEqual([bulkText(action, result).kind, bulkText(action, result).undo], ['info', true], action);
    }
  });

  test('every class, in order, each with its words', () => {
    const all = upd({
      results: wrote(2), skipped: ['s1'], events: ['e1', 'e2'], inactive: ['i1'], unchanged: ['u1'], shared: ['h1'], missing: ['m1'],
    });
    assert.equal(text('bulkComplete', all).text, "2 completed, 1 skipped: files not in storage yet, 2 events left alone, 1 not active, 1 already completed, 1 skipped: shared id, 1 deleted in another tab");
    assert.equal(text('bulkColor', all).text, "Color set for 2 items, 1 skipped: files not in storage yet, 2 events left alone, 1 not active, 1 already that color, 1 skipped: shared id, 1 deleted in another tab");
    assert.equal(text('bulkTop', all).text, "2 moved to the top, 1 skipped: files not in storage yet, 2 events left alone, 1 not active, 1 already completed, 1 skipped: shared id, 1 deleted in another tab");
  });

  test('each class is a count of distinct ids, once per id however it was listed', () => {
    const out = text('bulkComplete', upd({ results: [], shared: ['h', 'h', 'h2'], skipped: ['s', 's'], missing: ['m', 'm'], events: ['e', 'e'], unchanged: ['u', 'u', 'u'] }));
    assert.equal(out.text, '1 skipped: files not in storage yet, 1 event left alone, 1 already completed, 2 skipped: shared id, 1 deleted in another tab');
  });

  test('nothing written: no lead, info, no Undo (a noop and a written result with no entries alike)', () => {
    assert.deepEqual(text('bulkComplete', { status: 'noop', results: [], unchanged: [], skipped: [], events: ['e1', 'e2'], shared: [], missing: [] }), { text: '2 events left alone', kind: 'info', undo: false });
    assert.deepEqual(text('bulkComplete', { status: 'noop', results: [], unchanged: ['a'], skipped: [], events: [], shared: [], missing: [] }), { text: '1 already completed', kind: 'info', undo: false });
    assert.deepEqual(text('bulkColor', { status: 'noop', results: [], unchanged: ['a', 'b'], skipped: [], events: [], shared: [], missing: [] }), { text: '2 already that color', kind: 'info', undo: false });
    assert.deepEqual(text('bulkDelete', { status: 'noop', removed: [], skipped: [], shared: [], missing: ['m'] }), { text: '1 deleted in another tab', kind: 'info', undo: false });
    assert.deepEqual(text('bulkDelete', { status: 'noop', removed: [], skipped: ['i'], shared: ['s'], missing: [] }),
      { text: '1 skipped: files not in storage yet, 1 skipped: shared id', kind: 'info', undo: false });
    assert.deepEqual(text('bulkTop', { status: 'noop', results: [], skipped: [], inactive: ['a', 'b'], shared: [], missing: [] }), { text: '2 not active', kind: 'info', undo: false });
  });

  test('a noop that still lists entries (n counts a written status only): never an Undo, never the lead', () => {
    assert.deepEqual(text('bulkDelete', { status: 'noop', removed: wrote(2), skipped: [], shared: [], missing: [] }), { text: WORDS.bulkNoneLeft, kind: 'info', undo: false });
    assert.deepEqual(text('bulkComplete', { status: 'noop', results: wrote(2), skipped: ['s'] }), { text: '1 skipped: files not in storage yet', kind: 'info', undo: false });
  });

  test('a Move noop with results is atTop or atBottom, the clauses after a comma and no period, no Undo', () => {
    const noop = (over = {}) => ({ status: 'noop', results: wrote(2), skipped: [], inactive: [], shared: [], missing: [], ...over });
    assert.deepEqual(text('bulkTop', noop()), { text: WORDS.atTop, kind: 'info', undo: false });
    assert.deepEqual(text('bulkBottom', noop()), { text: WORDS.atBottom, kind: 'info', undo: false });
    assert.deepEqual(text('bulkTop', noop({ skipped: ['s'], inactive: ['a', 'b'] })), { text: 'Already at the top, 1 skipped: files not in storage yet, 2 not active', kind: 'info', undo: false });
    assert.equal(text('bulkBottom', noop({ missing: ['m'] })).text, 'Already at the bottom, 1 deleted in another tab');
  });

  test('refusals, failures and a missing status are the error text with no Undo', () => {
    const cases = [
      [{ status: 'refused', reason: 'read-only', why: 'unreadable' }, "Your saved tasks can't be read, so nothing can be changed."],
      [{ status: 'refused', reason: 'foreign-pending' }, WORDS.foreign],
      [{ status: 'refused', reason: 'closed' }, WORDS.reload],
      [{ status: 'refused', reason: 'not-loaded' }, WORDS.reload],
      [{ status: 'refused', reason: 'files' }, WORDS.filesDown],
      [{ status: 'refused', reason: 'other' }, WORDS.failed],
      [{ status: 'failed', cause: 'full' }, WORDS.full],
      [{ status: 'failed', cause: 'lock-wait' }, WORDS.lockWait],
      [{ status: 'failed', cause: 'stale' }, WORDS.stale],
      [{ status: 'failed', cause: 'x' }, WORDS.failed],
      [{ status: 'missing' }, WORDS.missing],
    ];
    for (const action of BULK_ACTIONS) {
      for (const [result, want] of cases) {
        // a refusal that carries a written-looking `results` still never offers an Undo
        assert.deepEqual(text(action, { ...result, results: wrote(2), removed: wrote(2) }), { text: want, kind: 'error', undo: false }, `${action} ${JSON.stringify(result)}`);
      }
    }
    assert.equal(text('bulkTop', { status: 'refused', reason: 'inline' }).text, WORDS.moveInline, 'a Move says "moved"');
    assert.equal(text('bulkBottom', { status: 'refused', reason: 'inline' }).text, WORDS.moveInline);
    assert.equal(text('bulkComplete', { status: 'refused', reason: 'inline' }).text, WORDS.inline);
    assert.equal(text('bulkTop', { status: 'refused', reason: 'repeated' }).text, WORDS.moveRepeated);
  });

  test('a status the store does not give is an error, never a success', () => {
    assert.deepEqual(text('bulkComplete', { status: 'weird', results: wrote(2) }), { text: WORDS.failed, kind: 'error', undo: false });
  });

  test('a caller\'s mistake is a TypeError naming the function', () => {
    assert.throws(() => bulkText('complete', upd()), (e) => e instanceof TypeError && /^bulkText: /.test(e.message));
    assert.throws(() => bulkText('constructor', upd()), TypeError);
    for (const bad of [null, undefined, 'written', {}, { status: 5 }]) assert.throws(() => bulkText('bulkComplete', bad), (e) => e instanceof TypeError && /^bulkText: /.test(e.message));
  });

  test('a stored title or any other value never reaches a text: only ids\' counts do', () => {
    const out = bulkText('bulkComplete', upd({ results: [{ status: 'written', id: '<img src=x onerror=alert(1)>', before: {}, after: {} }], skipped: ['<b>x</b>'] }));
    assert.doesNotMatch(out.text, /[<>]/);
  });
});

describe('bulkUndoText (v1.4.3, item 6)', () => {
  const text = (action, result) => {
    const out = bulkUndoText(action, result);
    return out === null ? null : { text: out.text, kind: out.kind, undo: out.undo };
  };
  const wr = (extra) => ({ status: 'written', ...extra });

  test('everything back shows nothing, for each of the three Undos', () => {
    assert.equal(text('undoUpdates', wr({ restored: [{ id: 'a', fields: ['color'] }], skipped: [], missing: [] })), null);
    assert.equal(text('undoMoves', wr({ moved: [{ id: 'a' }, { id: 'b' }], skipped: [], missing: [] })), null);
    assert.equal(text('undoRemoval', wr({ reinserted: [{ id: 'a' }], skipped: [] })), null);
  });

  test('some back says undoSome (info, no Undo)', () => {
    const some = { text: WORDS.undoSome, kind: 'info', undo: false };
    assert.deepEqual(text('undoUpdates', wr({ restored: [{ id: 'a' }], skipped: [{ id: 'b', fields: [] }], missing: [] })), some);
    assert.deepEqual(text('undoUpdates', wr({ restored: [{ id: 'a' }], skipped: [], missing: ['b'] })), some);
    assert.deepEqual(text('undoMoves', wr({ moved: [{ id: 'a' }], skipped: ['x'], missing: [] })), some);
    assert.deepEqual(text('undoMoves', wr({ moved: [{ id: 'a' }], skipped: [], missing: ['x'] })), some);
    assert.deepEqual(text('undoRemoval', wr({ reinserted: [{ id: 'a' }], skipped: [{ id: 'b' }] })), some);
  });

  test('none back: the items are already back for a removal, else changed or deleted elsewhere', () => {
    assert.deepEqual(text('undoRemoval', wr({ reinserted: [], skipped: [{ id: 'a' }, { id: 'b' }] })), { text: WORDS.bulkUndoBack, kind: 'info', undo: false });
    assert.deepEqual(text('undoRemoval', { status: 'noop', reinserted: [], skipped: [{ id: 'a' }] }), { text: WORDS.bulkUndoBack, kind: 'info', undo: false });
    assert.deepEqual(text('undoRemoval', wr({ reinserted: [], skipped: [] })), { text: WORDS.bulkUndoNone, kind: 'error', undo: false });
    assert.deepEqual(text('undoUpdates', { status: 'noop', restored: [], skipped: [{ id: 'a', fields: [{ name: 'color', reason: 'changed' }] }], missing: [] }), { text: WORDS.bulkUndoNone, kind: 'error', undo: false });
    assert.deepEqual(text('undoUpdates', { status: 'noop', restored: [], skipped: [], missing: ['a'] }), { text: WORDS.bulkUndoNone, kind: 'error', undo: false });
    assert.deepEqual(text('undoMoves', { status: 'noop', moved: [], skipped: ['a'], missing: [] }), { text: WORDS.bulkUndoNone, kind: 'error', undo: false }, 'not a removal: never "already back"');
  });

  test('a refusal or a failure is the error text first; another status has no toast', () => {
    assert.deepEqual(text('undoUpdates', { status: 'refused', reason: 'foreign-pending', restored: [{ id: 'a' }] }), { text: WORDS.foreign, kind: 'error', undo: false });
    assert.deepEqual(text('undoRemoval', { status: 'failed', cause: 'full', reinserted: [] }), { text: WORDS.full, kind: 'error', undo: false });
    assert.deepEqual(text('undoMoves', { status: 'missing' }), { text: WORDS.missing, kind: 'error', undo: false });
    assert.equal(text('undoMoves', { status: 'weird', moved: [] }), null);
  });

  test('a caller\'s mistake is a TypeError naming the function', () => {
    for (const bad of ['complete', 'undoClear', 'undoSwap', 'bulkDelete', 'constructor']) assert.throws(() => bulkUndoText(bad, wr({})), (e) => e instanceof TypeError && /^bulkUndoText: /.test(e.message));
    for (const bad of [null, undefined, 'written', {}]) assert.throws(() => bulkUndoText('undoMoves', bad), (e) => e instanceof TypeError && /^bulkUndoText: /.test(e.message));
  });
});

// ---------- v1.5.2 (item 2): a move to another day ----------

describe('rescheduleReason (v1.5.2, item 2)', () => {
  const T = (n, raw = {}) => view({ id: `t_${n}`, due: '2026-12-23', ...raw }, n);
  const why = (v, extra = {}) => rescheduleReason(v, { views: extra.views ?? [v], state: READY, ...extra });
  const inline = { attachments: [{ name: 'a', type: '', dataURL: 'data:text/plain;base64,QQ==' }] };
  const readOnly = { ...READY, readOnly: 'unreadable' };
  const moving = { ...READY, inline: { moving: true } };

  test('a task, an event, an undated one, and a finished or past one can all be moved: null', () => {
    for (const v of [T(0), T(1, { kind: 'event' }), T(2, { due: '' }), T(3, { completed: true }), T(4, { kind: 'event', due: '2026-01-01' })]) assert.equal(why(v), null, v.id);
  });

  test('the store\'s reason first, then the item\'s: unmoved files, no id, a shared id', () => {
    assert.equal(why(T(0, inline), { state: readOnly }), WORDS.readOnly.unreadable);
    assert.equal(why(T(0), { state: { ...READY, phase: 'closed' } }), WORDS.reload);
    assert.equal(why(T(0), { state: { ...READY, pendingForeign: {} } }), WORDS.foreign);
    assert.equal(why(T(0, inline)), WORDS.moveInline);
    assert.equal(why(noId({ ...inline, due: '' })), WORDS.moveInline, 'the inline reason comes before the missing id');
    assert.equal(why(T(0, inline), { state: moving }), WORDS.movingReason);
    assert.equal(why(noId({})), WORDS.moveNoId);
    assert.equal(why(noId({}), { state: readOnly }), WORDS.readOnly.unreadable);
  });

  test('an id two views hold refuses either twin; an inline twin says the inline reason first', () => {
    const views = [T(0), T(1, { id: 't_0' })];
    for (const v of views) assert.equal(why(v, { views }), WORDS.moveRepeated, `the twin at ${v.index}`);
    const held = [T(0, inline), T(1, { id: 't_0' })];
    assert.equal(why(held[0], { views: held }), WORDS.moveInline);
    assert.equal(why(held[1], { views: held }), WORDS.moveRepeated);
  });

  test('a search, a type filter and a sort never refuse a date, though they refuse a move in the list', () => {
    const v = T(0);
    const narrowed = { query: 'x', type: 'tasks', sort: 'title' };
    assert.equal(moveFacts([v], [v], { state: READY, ...narrowed })[0].topReason, WORDS.moveSearch);
    assert.equal(why(v, narrowed), null);
  });

  test('a bad argument is a TypeError naming rescheduleReason', () => {
    assert.throws(() => rescheduleReason(null, { views: [], state: READY }), /^TypeError: rescheduleReason: /);
    assert.throws(() => rescheduleReason(T(0), { state: READY }), /^TypeError: rescheduleReason: /);
    assert.throws(() => rescheduleReason(T(0), { views: [] }), /^TypeError: rescheduleReason: /);
    assert.throws(() => rescheduleReason(T(0)), /^TypeError: rescheduleReason: /);
  });
});

describe('the words and the toast of a move to another day (v1.5.2, item 2)', () => {
  test('the exact strings', () => {
    assert.equal(WORDS.rescheduled('x', 'Thu, Dec 24'), 'Moved “x” to Thu, Dec 24');
    assert.equal(WORDS.dateChanged, "That item's date has changed since, so it wasn't moved. Try again.");
    assert.equal(WORDS.menuMoveDate, 'Move to date…');
    assert.equal(WORDS.moveDateTitle('x'), 'Move “x” to a date');
    assert.equal(WORDS.moveDateField, 'Date');
    assert.equal(WORDS.moveDateConfirm, 'Move');
    assert.equal(WORDS.moveDateNeeded, 'Choose a date.');
    assert.equal(WORDS.datePending, 'That item is still being moved. Try again in a moment.');
  });

  test('dateText: the weekday, and the year only when it is not today\'s, over a year\'s edge', () => {
    assert.equal(dateText('2026-12-24', '2026-12-23'), 'Thu, Dec 24');
    assert.equal(dateText('2026-12-31', '2026-12-31'), 'Thu, Dec 31');
    assert.equal(dateText('2027-01-01', '2026-12-31'), 'Fri, Jan 1, 2027');
    assert.equal(dateText('2025-12-31', '2026-01-01'), 'Wed, Dec 31, 2025');
    assert.equal(dateText('2027-01-05', '2027-01-04'), 'Tue, Jan 5');
    for (const [date, today] of [['', '2026-12-23'], ['2026-02-30', '2026-12-23'], ['2026-12-24', ''], ['2026-12-24', undefined]]) {
      assert.throws(() => dateText(date, today), /^TypeError: dateText: /, `${date} ${today}`);
    }
  });

  test('an event\'s label shares dateText\'s rule', () => {
    const e = view({ kind: 'event', due: '2027-01-01' });
    assert.equal(eventLabel(e, '2026-12-31').text, dateText('2027-01-01', '2026-12-31'));
  });

  test('a written reschedule says where it went, with Undo; a noop says nothing', () => {
    const written = { status: 'written', ctx: {} };
    assert.deepEqual({ ...resultText('reschedule', written, 'Alpha', 'Thu, Dec 24') }, { text: 'Moved “Alpha” to Thu, Dec 24', kind: 'info', undo: true });
    const long = 'x'.repeat(60);
    assert.equal(resultText('reschedule', written, long, 'Fri, Jan 1, 2027').text, `Moved “${shortTitle(long)}” to Fri, Jan 1, 2027`);
    assert.equal(resultText('reschedule', written, '', 'Thu, Dec 24').text, 'Moved “(Untitled)” to Thu, Dec 24');
    assert.equal(resultText('reschedule', { status: 'noop', ctx: {} }, 'A', 'Thu, Dec 24'), null);
  });

  test('refusals and failures: date-changed, missing, inline, repeated, the store\'s causes, and no Undo', () => {
    const refused = (reason, extra = {}) => ({ status: 'refused', reason, ids: ['a'], ctx: {}, ...extra });
    const text = (result) => {
      const out = resultText('reschedule', result, 'A', 'Thu, Dec 24');
      assert.deepEqual([out.kind, out.undo], ['error', false]);
      return out.text;
    };
    assert.equal(text(refused('date-changed')), WORDS.dateChanged);
    assert.equal(errorTextOf(refused('date-changed'), 'reschedule'), WORDS.dateChanged);
    assert.equal(text({ status: 'missing', ctx: {} }), WORDS.missing);
    assert.equal(text(refused('inline')), WORDS.moveInline);
    assert.equal(text(refused('repeated')), WORDS.moveRepeated);
    assert.equal(text(refused('read-only', { why: 'unreadable' })), WORDS.readOnly.unreadable);
    assert.equal(text({ status: 'failed', cause: 'lock-wait', ctx: {} }), WORDS.lockWait);
    assert.equal(text({ status: 'failed', cause: 'full', ctx: {} }), WORDS.full);
  });

  test('its Undo reads as undoUpdates: a twin or a re-date is undoChanged, a deleted item undoMissing', () => {
    const skipped = { status: 'noop', restored: [], skipped: [{ id: 'a', fields: [{ name: 'due', reason: 'repeated' }] }], missing: [] };
    assert.equal(resultText('undoUpdates', skipped, 'A').text, WORDS.undoChanged);
    assert.equal(resultText('undoUpdates', { status: 'noop', restored: [], skipped: [], missing: ['a'] }, 'A').text, WORDS.undoMissing);
  });
});
