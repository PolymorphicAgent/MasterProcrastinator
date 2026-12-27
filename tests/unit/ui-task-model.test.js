// Unit tests of src/ui/task-model.js (v1.3.7, item 8): everything the task dialog decides that needs no DOM. Pure, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): an untrimmed title compare in
// `changedFields` (a title with a trailing space counts as changed), a `titleError` that does not trim (a blank title passes), `sizeOf` showing `1024 KB`, an untouched color sent (`changedFields` comparing with the first swatch instead of the snapshot).
// v1.4.0 (item 7): the hidden event fields sent for a task (`changedFields` without the `values.kind === 'event'` guard); `kind` compared with the raw stored kind
// (a `kind: 'note'` item whose segment ends on Task sends `kind`); `startNeeded` checked on every save (a stored end-only event refused a title edit);
// `timeValue` that keeps the seconds; a location sent untrimmed.
// v1.4.1 (items 4 and 5): `addLead` or `removeLead` using `sort()` without a comparator; `dueTime` still event-only in `changedFields`; reminders compared by identity;
// `taskTimeError` on every save (without the touched check); `changedFields` accepting `[60, 60]`; `leadOf` trusting `1e3` or `1.5`; the 366th day not `far`;
// a duplicate or an 11th lead added; `leadLabel(0)` reading `0 minutes before`.
// v1.8.2 (item 5): the paused hint given for `on`; `leaving` given the sent hint; the defaults given while `leaving` or `locked`.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { itemView } from '../../src/core/schema.js';
import { SWATCHES } from '../../src/theme/presets.js';
import { cardModel } from '../../src/ui/list-model.js';
import {
  LEAD_MAX_COUNT, LEAD_MAX_MINUTES, LEAD_PRESETS, LEAD_UNITS, TASK_WORDS, addLead, changedFields, controlValues, createdLine, eventError, leadLabel, leadOf, leadText, reminderHint, removeLead, sizeOf,
  startingLeads, taskTimeError, timeValue, titleError,
} from '../../src/ui/task-model.js';

const view = (raw, index = 0) => itemView({ id: `t_${index}`, title: 'T', ...raw }, index);
const SNAP = Object.freeze({ title: 'Alpha', due: '2026-12-19', description: 'd', color: '#7c3aed', kind: 'task', dueTime: '', endTime: '', location: '', reminders: Object.freeze([]) });
const EVSNAP = Object.freeze({ ...SNAP, kind: 'event', dueTime: '14:00', endTime: '16:00', location: 'Room 4' });

describe('importing the module in Node', () => {
  test('it loads with no document and exports what the dialog uses', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    for (const f of [sizeOf, controlValues, timeValue, changedFields, titleError, eventError]) assert.equal(typeof f, 'function');
    assert.equal(Object.isFrozen(TASK_WORDS), true);
  });
});

describe('TASK_WORDS: the brief\'s exact strings', () => {
  test('titles, labels, placeholders, buttons, note, error and the question', () => {
    const W = TASK_WORDS;
    assert.deepEqual([W.newTitle, W.editTitle, W.viewTitle], ['New task', 'Edit task', 'View task']);
    assert.deepEqual([W.title, W.due, W.color, W.icon, W.description, W.markdown, W.attachments],
      ['Title', 'Due date', 'Color', 'Icon', 'Description', '(Markdown supported)', 'Attachments']);
    assert.equal(W.titlePlaceholder, 'What needs doing?');
    assert.equal(W.descriptionPlaceholder, 'Details, links, **bold**, _italic_…');
    assert.deepEqual([W.save, W.saving, W.cancel, W.close], ['Save', 'Saving…', 'Cancel', 'Close']);
    assert.deepEqual([W.upload, W.removeIcon, W.keepIcon, W.addFiles], ['Upload…', 'Remove icon', 'Keep icon', 'Add files…']);
    assert.equal(W.removeFile('a.txt'), 'Remove a.txt');
    assert.equal(W.keepFile('a.txt'), 'Keep a.txt');
    assert.deepEqual([W.currentIcon, W.noIcon, W.newBadge, W.removedOnSave], ['Current icon', 'No icon', 'new', 'removed on Save']);
    assert.deepEqual([W.iconNotShown, W.themeColor], ['Icon not shown yet', 'Theme color']);
    assert.equal(W.note, 'Ctrl+Enter to save');
    assert.equal(W.taskColor, 'Task color');
    assert.equal(W.titleNeeded, 'Give the task a title.');
    // Changes on purpose in v1.4.0 (item 7, point 13): the question can be about an event, so it says "item".
    assert.equal(W.questionTitle, 'This item was deleted');
    assert.equal(W.questionText, 'Another tab deleted this item while you were editing it. Save your changes as a new item, or discard them.');
    assert.deepEqual([W.saveAsNew, W.discard], ['Save as new', 'Discard']);
  });

  test('v1.4.0 (item 7): the event words', () => {
    const W = TASK_WORDS;
    assert.deepEqual([W.newEventTitle, W.editEventTitle, W.viewEventTitle], ['New event', 'Edit event', 'View event']);
    assert.deepEqual([W.kindGroup, W.kindTask, W.kindEvent], ['Item type', 'Task', 'Event']);
    assert.deepEqual([W.location, W.locationPlaceholder, W.eventDate], ['Location', 'Where?', 'Date']);
    assert.deepEqual([W.startsAt, W.to, W.startTime, W.endTime], ['Starts at', 'to', 'Start time', 'End time']);
    assert.equal(W.dateNeeded, 'Events need a date.');
    assert.equal(W.startNeeded, 'Add a start time, or clear the end time.');
    assert.equal(W.eventTitleNeeded, 'Give the event a title.');
    assert.equal(W.eventColor, 'Event color');
    assert.equal(W.titleNeeded, 'Give the task a title.', 'a task keeps its sentence');
  });

  test('v1.4.2 (item 5): the titles of a dialog opened from an insert line say the place', () => {
    const W = TASK_WORDS;
    assert.equal(W.newAtTitle(3), 'New task at position 3');
    assert.equal(W.newEventAtTitle(3), 'New event at position 3');
    assert.equal(W.newAtTitle(1), 'New task at position 1');
    assert.equal(W.newEventAtTitle(12), 'New event at position 12');
    assert.equal(W.newTitle, 'New task', 'the plain titles stay');
    assert.equal(W.newEventTitle, 'New event');
  });

  test('every value is a string or a function of a name, and nothing holds markup, a URL or a color literal', () => {
    for (const [key, value] of Object.entries(TASK_WORDS)) {
      const text = typeof value === 'function' ? value('x') : value;
      assert.equal(typeof text, 'string', key);
      assert.notEqual(text, '', key);
      assert.doesNotMatch(text, /[<>]|https?:|#[0-9a-f]{3,6}\b/i, key);
    }
  });
});

describe('sizeOf', () => {
  test('bytes, whole KB and one-decimal MB', () => {
    assert.equal(sizeOf(0), '0 B');
    assert.equal(sizeOf(1), '1 B');
    assert.equal(sizeOf(512), '512 B');
    assert.equal(sizeOf(1023), '1023 B');
    assert.equal(sizeOf(1024), '1 KB');
    assert.equal(sizeOf(12 * 1024), '12 KB');
    assert.equal(sizeOf(1536), '2 KB');
    assert.equal(sizeOf(1024 * 1024), '1.0 MB');
    assert.equal(sizeOf(Math.round(3.4 * 1024 * 1024)), '3.4 MB');
    assert.equal(sizeOf(25 * 1024 * 1024), '25.0 MB');
  });

  test('the edge below 1 MB never reads 1024 KB', () => {
    assert.equal(sizeOf(1024 * 1024 - 1), '1.0 MB');
    assert.equal(sizeOf(1024 * 1024 - 100), '1.0 MB');
    assert.equal(sizeOf(1024 * 1023 + 511), '1023 KB');
  });

  test('a fraction of a byte is cut, and a bad argument is a TypeError naming sizeOf', () => {
    assert.equal(sizeOf(0.5), '0 B');
    for (const bad of [-1, NaN, Infinity, '12', null, undefined, {}]) assert.throws(() => sizeOf(bad), /^TypeError: sizeOf: /);
  });
});

describe('controlValues', () => {
  test('the view\'s title, due and description, and its color', () => {
    assert.deepEqual({ ...controlValues(view({ title: 'Alpha', due: '2026-12-19', description: 'd', color: '#112233' })) },
      { title: 'Alpha', due: '2026-12-19', description: 'd', color: '#112233', kind: 'task', dueTime: '', endTime: '', location: '', reminders: [] });
  });

  test('no color is the first swatch; an empty title, due and description stay empty', () => {
    assert.deepEqual({ ...controlValues(view({ title: '' })) }, { title: '', due: '', description: '', color: SWATCHES[0].value, kind: 'task', dueTime: '', endTime: '', location: '', reminders: [] });
  });

  test('an invalid stored due is the view\'s own (empty), so it is never sent', () => {
    assert.equal(controlValues(view({ due: '2026-02-30' })).due, '');
  });

  test('a short color is passed as it is (the control normalizes it, the dialog reads that back)', () => {
    assert.equal(controlValues(view({ color: '#abc' })).color, '#abc');
  });

  test('v1.4.0: an event gives its kind, times and location; a task\'s stored event fields are given too (hidden, never sent)', () => {
    assert.deepEqual({ ...controlValues(view({ kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '16:00', location: 'Room 4' })) },
      { title: 'T', due: '2026-12-19', description: '', color: SWATCHES[0].value, kind: 'event', dueTime: '14:00', endTime: '16:00', location: 'Room 4', reminders: [] });
    const task = controlValues(view({ kind: 'task', dueTime: '10:00', location: 'Hall' }));
    assert.deepEqual([task.kind, task.dueTime, task.location], ['task', '10:00', 'Hall']);
  });

  test('v1.4.0: an unknown kind is a task; an absent or invalid time is empty (a stored 9:30 shows empty); the location is a string', () => {
    for (const kind of ['note', null, 5, undefined]) assert.equal(controlValues(view({ kind })).kind, 'task', String(kind));
    for (const kind of ['note', null, 5, undefined, 'Event']) assert.equal(controlValues({ kind }).kind, 'task', `a view object as it is: ${String(kind)}`);
    const odd = controlValues(view({ kind: 'event', dueTime: '9:30', endTime: '25:00', location: 5 }));
    assert.deepEqual([odd.dueTime, odd.endTime, odd.location], ['', '', '']);
    const absent = controlValues(view({ kind: 'event' }));
    assert.deepEqual([absent.dueTime, absent.endTime, absent.location], ['', '', '']);
    assert.equal(controlValues(view({ kind: 'event', dueTime: '08:05:30' })).dueTime, '', 'a stored value with seconds is not a time of the view');
  });

  test('the result is frozen; a non-object is a TypeError naming controlValues', () => {
    assert.equal(Object.isFrozen(controlValues(view({}))), true);
    for (const bad of [null, undefined, 'x', 5]) assert.throws(() => controlValues(bad), /^TypeError: controlValues: /);
  });
});

describe('changedFields', () => {
  test('equal values change nothing', () => {
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP }) }, {});
  });

  test('each field alone', () => {
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, title: 'Beta' }) }, { title: 'Beta' });
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, due: '2026-12-20' }) }, { due: '2026-12-20' });
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, description: 'e' }) }, { description: 'e' });
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, color: '#ff0000' }) }, { color: '#ff0000' });
  });

  test('the title is compared trimmed on both sides and sent trimmed', () => {
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, title: '  Alpha \t' }) }, {}, 'only whitespace added');
    assert.deepEqual({ ...changedFields({ ...SNAP, title: ' Alpha ' }, { ...SNAP, title: 'Alpha' }) }, {}, 'only whitespace in the snapshot');
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, title: '  Beta  ' }) }, { title: 'Beta' });
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, title: '   ' }) }, { title: '' }, 'an emptied title is a change (titleError refuses it)');
  });

  test('the other three are compared as they are: whitespace in the description counts', () => {
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, description: 'd ' }) }, { description: 'd ' });
  });

  test('an untouched color or due is never sent: a snapshot of what the controls read back', () => {
    // `#abc` was given to the color input, which reads back `#aabbcc`; an invalid due reads back ''. Both are the snapshot, so neither is sent.
    const snapshot = { ...SNAP, title: 'x', due: '', description: '', color: '#aabbcc' };
    assert.deepEqual({ ...changedFields(snapshot, { ...snapshot }) }, {});
    // an item with no color: the first swatch is the snapshot, so it is not sent either
    const none = { ...controlValues(view({})) };
    assert.deepEqual({ ...changedFields(none, { ...none }) }, {});
    assert.deepEqual({ ...changedFields(none, { ...none, color: SWATCHES[1].value }) }, { color: SWATCHES[1].value });
  });

  test('several fields at once; the result is frozen', () => {
    const out = changedFields(SNAP, { ...SNAP, title: 'B', due: '', description: 'e' });
    assert.deepEqual({ ...out }, { title: 'B', due: '', description: 'e' });
    assert.equal(Object.isFrozen(out), true);
  });

  test('a bad snapshot or values is a TypeError naming changedFields and the field, never the value', () => {
    assert.throws(() => changedFields(null, SNAP), /^TypeError: changedFields: snapshot must be an object$/);
    assert.throws(() => changedFields(SNAP, undefined), /^TypeError: changedFields: values must be an object$/);
    assert.throws(() => changedFields({ ...SNAP, due: 5 }, SNAP), /^TypeError: changedFields: snapshot\.due must be a string$/);
    assert.throws(() => changedFields(SNAP, { ...SNAP, location: undefined }), /^TypeError: changedFields: values\.location must be a string$/);
    assert.throws(() => changedFields({ ...SNAP, dueTime: 5 }, SNAP), /^TypeError: changedFields: snapshot\.dueTime must be a string$/);
    assert.throws(() => changedFields(SNAP, { ...SNAP, kind: 'note' }), /^TypeError: changedFields: values\.kind must be task or event$/);
    assert.throws(() => changedFields(SNAP, { ...SNAP, color: undefined }), /^TypeError: changedFields: values\.color must be a string$/);
    const err = (() => { try { changedFields(SNAP, { ...SNAP, title: { secret: 'SECRET' } }); } catch (e) { return e; } return null; })();
    assert.ok(err instanceof TypeError);
    assert.doesNotMatch(err.message, /SECRET/);
  });
});

describe('titleError', () => {
  test('an empty or blank title is titleNeeded, any other is null', () => {
    for (const title of ['', ' ', '   ', '\t\n ']) assert.equal(titleError({ title }), TASK_WORDS.titleNeeded, JSON.stringify(title));
    for (const title of ['a', ' a ', '0', '…']) assert.equal(titleError({ title }), null, JSON.stringify(title));
  });

  test('a bad argument is a TypeError naming titleError', () => {
    for (const bad of [null, undefined, {}, { title: 5 }, 'x']) assert.throws(() => titleError(bad), /^TypeError: titleError: /);
  });
});

describe('timeValue (v1.4.0, item 7)', () => {
  test('HH:MM stays; a value with seconds or fractions is cut to HH:MM', () => {
    assert.equal(timeValue('14:30'), '14:30');
    assert.equal(timeValue('00:00'), '00:00');
    assert.equal(timeValue('23:59'), '23:59');
    assert.equal(timeValue('08:05:30'), '08:05');
    assert.equal(timeValue('08:05:30.250'), '08:05');
  });

  test('an empty, invalid or non-string value is empty', () => {
    for (const v of ['', '9:30', '25:00', '12:60', '12:30:99x', '12:30:', '12-30', ' 12:30', '12:30 PM', 'abc', '08:05:3']) assert.equal(timeValue(v), '', JSON.stringify(v));
    for (const v of [null, undefined, 5, {}, ['12:30']]) assert.equal(timeValue(v), '', String(v));
  });
});

describe('changedFields: the event fields and kind (v1.4.0, item 7)', () => {
  test('an untouched event changes nothing', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP }) }, {});
  });

  test('each event field alone, on an event', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, dueTime: '15:00' }) }, { dueTime: '15:00' });
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, endTime: '' }) }, { endTime: '' }, 'a cleared end time is sent as empty');
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, location: 'Hall' }) }, { location: 'Hall' });
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, due: '2026-12-20' }) }, { due: '2026-12-20' });
  });

  test('the location is compared trimmed on both sides and sent trimmed', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, location: '  Room 4 ' }) }, {});
    assert.deepEqual({ ...changedFields({ ...EVSNAP, location: ' Room 4 ' }, { ...EVSNAP, location: 'Room 4' }) }, {});
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, location: '  Hall \t' }) }, { location: 'Hall' });
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, location: '   ' }) }, { location: '' });
  });

  test('a new event: kind, title and due are sent, and no empty optional field', () => {
    const fresh = { title: '', due: '', description: '', color: SWATCHES[0].value, kind: 'task', dueTime: '', endTime: '', location: '', reminders: [] };
    const values = { ...fresh, title: ' Team sync ', due: '2026-12-19', kind: 'event' };
    assert.deepEqual({ ...changedFields(fresh, values) }, { title: 'Team sync', due: '2026-12-19', kind: 'event' });
    assert.deepEqual({ ...changedFields(fresh, { ...values, dueTime: '13:00', endTime: '14:00', location: ' Lab ' }) },
      { title: 'Team sync', due: '2026-12-19', kind: 'event', dueTime: '13:00', endTime: '14:00', location: 'Lab' });
  });

  // Changes on purpose in v1.4.1 (item 5): `dueTime` is a task's field too, so it is sent for a task when it differs; `endTime` and `location` stay event-only.
  test('a task sends no event-only field (endTime, location), even when its hidden values were changed; its dueTime is sent when changed', () => {
    const task = { ...SNAP, dueTime: '10:00', endTime: '11:00', location: 'Hall' };
    assert.deepEqual({ ...changedFields(task, { ...task, endTime: '', location: 'Elsewhere' }) }, {});
    assert.deepEqual({ ...changedFields(task, { ...task, dueTime: '12:00', endTime: '', location: 'Elsewhere' }) }, { dueTime: '12:00' });
    assert.deepEqual({ ...changedFields(task, { ...task, location: 'Elsewhere', title: 'Beta' }) }, { title: 'Beta' });
  });

  test('event to task sends only kind: the end time and location stay stored, whatever was typed; the start is the due time and is sent only when changed', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, kind: 'task' }) }, { kind: 'task' });
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, kind: 'task', endTime: '', location: 'x' }) }, { kind: 'task' });
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, kind: 'task', dueTime: '' }) }, { kind: 'task', dueTime: '' });
  });

  test('task to event sends kind, and the event fields only if they differ from the snapshot', () => {
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, kind: 'event' }) }, { kind: 'event' });
    const hidden = { ...SNAP, dueTime: '10:00', location: 'Hall' };
    assert.deepEqual({ ...changedFields(hidden, { ...hidden, kind: 'event' }) }, { kind: 'event' }, 'stored hidden values come back untouched and unsent');
    assert.deepEqual({ ...changedFields(hidden, { ...hidden, kind: 'event', location: 'Lab' }) }, { kind: 'event', location: 'Lab' });
  });

  test('an unknown kind: the snapshot says task, so Task sends no kind, also after Event and Task again', () => {
    const note = { ...SNAP, ...controlValues({ kind: 'note', title: 'Alpha', due: '2026-12-19', description: 'd', color: '#7c3aed' }) };
    assert.equal(note.kind, 'task');
    assert.deepEqual({ ...changedFields(note, { ...note, kind: 'task' }) }, {}, 'never pressed');
    // Changes on purpose in v1.4.1: a typed start time is the task's due time now and would be sent, so the hidden value here is the end time.
    const afterEventThenTask = { ...note, kind: 'event', endTime: '10:00' };
    afterEventThenTask.kind = 'task';
    assert.deepEqual({ ...changedFields(note, afterEventThenTask) }, {}, 'Event then Task again');
    assert.deepEqual({ ...changedFields(note, { ...note, kind: 'task', title: 'Beta' }) }, { title: 'Beta' }, 'a title edit keeps the unknown kind (nothing sent for it)');
    assert.deepEqual({ ...changedFields(note, { ...note, kind: 'event' }) }, { kind: 'event' }, 'the user\'s change is written');
  });

  test('an untouched stored 9:30 reads empty and is never sent', () => {
    const odd = { ...SNAP, ...controlValues(view({ kind: 'event', title: 'Alpha', due: '2026-12-19', description: 'd', color: '#7c3aed', dueTime: '9:30' })) };
    assert.equal(odd.dueTime, '');
    assert.deepEqual({ ...changedFields(odd, { ...odd }) }, {});
    assert.deepEqual({ ...changedFields(odd, { ...odd, dueTime: timeValue('09:30:00') }) }, { dueTime: '09:30' });
  });
});

describe('titleError: an event has its own sentence (v1.4.0, item 7)', () => {
  test('a blank title is eventTitleNeeded for an event, titleNeeded otherwise', () => {
    assert.equal(titleError({ title: '  ', kind: 'event' }), TASK_WORDS.eventTitleNeeded);
    assert.equal(titleError({ title: '', kind: 'task' }), TASK_WORDS.titleNeeded);
    assert.equal(titleError({ title: '' }), TASK_WORDS.titleNeeded);
    assert.equal(titleError({ title: 'x', kind: 'event' }), null);
  });
});

describe('eventError (v1.4.0, item 7)', () => {
  const fresh = Object.freeze({ title: 'x', due: '', description: '', color: SWATCHES[0].value, kind: 'task', dueTime: '', endTime: '', location: '' });

  test('a task never has an event error, whatever its fields hold', () => {
    assert.equal(eventError({ ...SNAP, due: '', endTime: '10:00' }, SNAP), null);
    assert.equal(eventError({ ...SNAP, due: '', endTime: '10:00' }, fresh), null);
  });

  test('an event without a date is dateNeeded, on every save, also when nothing else changed', () => {
    assert.deepEqual({ ...eventError({ ...EVSNAP, due: '' }, { ...EVSNAP, due: '' }) }, { field: 'due', text: TASK_WORDS.dateNeeded });
    assert.deepEqual({ ...eventError({ ...fresh, kind: 'event' }, fresh) }, { field: 'due', text: TASK_WORDS.dateNeeded });
    assert.equal(eventError({ ...EVSNAP, due: '2026-12-19' }, EVSNAP), null);
  });

  test('the date is asked first when both are wrong', () => {
    assert.equal(eventError({ ...fresh, kind: 'event', endTime: '10:00' }, fresh).field, 'due');
  });

  test('a new event with an end and no start is startNeeded; with both, or neither, it is fine', () => {
    const values = { ...fresh, kind: 'event', due: '2026-12-19' };
    assert.deepEqual({ ...eventError({ ...values, endTime: '10:00' }, fresh) }, { field: 'start', text: TASK_WORDS.startNeeded });
    assert.equal(eventError({ ...values, dueTime: '09:00', endTime: '10:00' }, fresh), null);
    assert.equal(eventError({ ...values, dueTime: '09:00' }, fresh), null);
    assert.equal(eventError(values, fresh), null);
  });

  test('a stored end-only event saves untouched (a title edit), and asks only once a time was touched', () => {
    const stored = { ...EVSNAP, dueTime: '', endTime: '09:00' };
    assert.equal(eventError({ ...stored, title: 'Renamed' }, stored), null, 'the title edit is saved and endTime stays');
    assert.deepEqual({ ...changedFields(stored, { ...stored, title: 'Renamed' }) }, { title: 'Renamed' }, 'and only the title is sent');
    assert.equal(eventError({ ...stored, endTime: '10:00' }, stored).field, 'start', 'a changed end time');
    assert.equal(eventError({ ...stored, endTime: '' }, stored), null, 'clearing the end time is the way out');
    assert.equal(eventError({ ...stored, dueTime: '08:00' }, stored), null, 'adding a start time is the other');
  });

  test('clearing the start time of an event that has an end asks for it', () => {
    assert.equal(eventError({ ...EVSNAP, dueTime: '' }, EVSNAP).field, 'start');
  });

  test('a bad argument is a TypeError naming eventError and the field', () => {
    assert.throws(() => eventError(null, EVSNAP), /^TypeError: eventError: values must be an object$/);
    assert.throws(() => eventError(EVSNAP, undefined), /^TypeError: eventError: snapshot must be an object$/);
    assert.throws(() => eventError({ ...EVSNAP, endTime: 5 }, EVSNAP), /^TypeError: eventError: values\.endTime must be a string$/);
    assert.throws(() => eventError(EVSNAP, { ...EVSNAP, kind: 'x' }), /^TypeError: eventError: snapshot\.kind must be task or event$/);
  });

  test('the result is frozen', () => {
    assert.equal(Object.isFrozen(eventError({ ...EVSNAP, due: '' }, EVSNAP)), true);
  });
});

describe('TASK_WORDS: the due time and the reminders (v1.4.1, item 5)', () => {
  test('the exact strings', () => {
    const W = TASK_WORDS;
    assert.deepEqual([W.dueTimeCaption, W.dueTimeLabel], ['Due time (optional)', 'Due time']);
    assert.deepEqual([W.remindMe, W.remindHint], ['Remind me', '(pick any number)']);
    // Changes on purpose in v1.8.2: the line under Remind me follows the reminders' mode (`remindLater` is gone)
    assert.equal(W.remindLocked, 'Reminders are sent by the reminder server and need an access key. Unlock it in Settings › Notifications.');
    assert.equal(W.remindPaused, 'Reminders are paused in Settings › Notifications.');
    assert.equal(W.remindOn, 'Sent through ntfy to your topic.');
    assert.equal(Object.hasOwn(W, 'remindLater'), false);
    assert.deepEqual([W.leadAtTime, W.customLead, W.customAmount, W.customUnit], ['At the time', 'Custom', 'Custom amount', 'Unit']);
    assert.deepEqual([W.unitMinutes, W.unitHours, W.unitDays, W.addLead], ['minutes', 'hours', 'days', '＋ Add']);
    assert.equal(W.removeLead(leadLabel(120)), 'Remove reminder: 2 hours before');
    assert.equal(W.removeLead(leadLabel(0)), 'Remove reminder: At the time');
    assert.equal(W.leadDuplicate(leadLabel(1440)), '1 day before is already in the list');
    assert.equal(W.leadDuplicate(leadLabel(0)), 'At the time is already in the list');
    assert.equal(W.leadAmount, 'Enter a whole number, 1 or more.');
    assert.equal(W.leadFar, 'Reminders can be at most 365 days before.');
    assert.equal(W.leadTooMany, 'An item can have up to 10 reminders.');
    assert.equal(W.timeNeedsDate, 'Add a due date, or clear the time.');
  });
});

describe('the reminders in the task dialog (v1.8.2, item 5)', () => {
  test('the hint per mode: on, paused, and locked for every mode that sends nothing', () => {
    const W = TASK_WORDS;
    assert.deepEqual(['on', 'paused', 'locked', 'leaving', 'unknown', undefined, 'toString'].map(reminderHint),
      [W.remindOn, W.remindPaused, W.remindLocked, W.remindLocked, W.remindLocked, W.remindLocked, W.remindLocked]);
  });

  test('the lead times a New starts with: the defaults while unlocked (on or paused), else none', () => {
    const defaults = Object.freeze([60, 1440]);
    assert.equal(startingLeads({ mode: 'on', defaults }), defaults);
    assert.equal(startingLeads({ mode: 'paused', defaults }), defaults);
    for (const mode of ['locked', 'leaving', 'unknown']) assert.equal(startingLeads({ mode, defaults }), null, mode);
    assert.equal(startingLeads({ mode: 'on', defaults: [] }), null, 'empty at first: nothing is set');
    assert.equal(startingLeads(null), null);
    assert.equal(startingLeads(undefined), null);
  });
});

describe('the lead constants (v1.4.1, item 4)', () => {
  test('presets in F3\'s order, the units in minutes, the dialog\'s caps; all frozen', () => {
    assert.deepEqual([...LEAD_PRESETS], [1440, 60]);
    assert.deepEqual({ ...LEAD_UNITS }, { minutes: 1, hours: 60, days: 1440 });
    assert.equal(LEAD_MAX_MINUTES, 365 * 1440);
    assert.equal(LEAD_MAX_COUNT, 10);
    assert.equal(Object.isFrozen(LEAD_PRESETS), true);
    assert.equal(Object.isFrozen(LEAD_UNITS), true);
  });
});

describe('leadText and leadLabel', () => {
  test('the largest of days, hours and minutes that divides evenly, singular at 1', () => {
    const rows = [[1, '1 minute'], [60, '1 hour'], [90, '90 minutes'], [1440, '1 day'], [1500, '25 hours'], [2880, '2 days'], [0, '0 minutes'], [30, '30 minutes'], [120, '2 hours'],
      [525600, '365 days'], [61, '61 minutes']];
    for (const [m, text] of rows) assert.equal(leadText(m), text, String(m));
  });

  test('the label is the text and " before"; 0 is At the time (both kinds)', () => {
    assert.equal(leadLabel(1440), '1 day before');
    assert.equal(leadLabel(60), '1 hour before');
    assert.equal(leadLabel(90), '90 minutes before');
    assert.equal(leadLabel(0), 'At the time');
    assert.equal(leadLabel(0), TASK_WORDS.leadAtTime);
  });

  test('a negative, fractional, unsafe or non-number is a TypeError naming the function', () => {
    for (const bad of [-1, 1.5, NaN, Infinity, 2 ** 53, '60', null, undefined]) {
      assert.throws(() => leadText(bad), /^TypeError: leadText: /, String(bad));
      assert.throws(() => leadLabel(bad), /^TypeError: leadLabel: /, String(bad));
    }
  });
});

describe('leadOf', () => {
  test('a whole amount of 1 to 6 digits and a unit is the minutes', () => {
    assert.deepEqual({ ...leadOf('30', 'minutes') }, { minutes: 30 });
    assert.deepEqual({ ...leadOf('2', 'hours') }, { minutes: 120 });
    assert.deepEqual({ ...leadOf('1', 'days') }, { minutes: 1440 });
    assert.deepEqual({ ...leadOf('007', 'minutes') }, { minutes: 7 });
    assert.deepEqual({ ...leadOf('24', 'hours') }, { minutes: 1440 }, 'a custom 24 hours is the 1-day preset');
  });

  test('probe 1\'s typed values: 1e3, 1.5, -2, abc, empty, a leading space, 0 and 8 digits are amount', () => {
    for (const amount of ['1e3', '1.5', '-2', 'abc', '', ' 5', '5 ', '0', '000', '99999999', '+5', '１２']) assert.deepEqual({ ...leadOf(amount, 'minutes') }, { error: 'amount' }, JSON.stringify(amount));
    for (const amount of [5, null, undefined, {}]) assert.deepEqual({ ...leadOf(amount, 'minutes') }, { error: 'amount' }, String(amount));
  });

  test('365 days is fine, 366 days is far (also in hours and minutes); the edge is the minute', () => {
    assert.deepEqual({ ...leadOf('365', 'days') }, { minutes: 525600 });
    assert.deepEqual({ ...leadOf('366', 'days') }, { error: 'far' });
    assert.deepEqual({ ...leadOf('8760', 'hours') }, { minutes: 525600 });
    assert.deepEqual({ ...leadOf('8761', 'hours') }, { error: 'far' });
    assert.deepEqual({ ...leadOf('525600', 'minutes') }, { minutes: 525600 });
    assert.deepEqual({ ...leadOf('525601', 'minutes') }, { error: 'far' });
    assert.deepEqual({ ...leadOf('999999', 'days') }, { error: 'far' });
  });

  test('an unknown unit is a TypeError naming leadOf, also an inherited name', () => {
    for (const unit of ['weeks', '', 'toString', '__proto__', 'constructor', null, undefined, 5]) assert.throws(() => leadOf('5', unit), /^TypeError: leadOf: unit must be minutes, hours or days$/, String(unit));
  });

  test('the result is frozen', () => {
    assert.equal(Object.isFrozen(leadOf('5', 'minutes')), true);
    assert.equal(Object.isFrozen(leadOf('x', 'minutes')), true);
  });
});

describe('addLead and removeLead', () => {
  test('a new value goes in numerically: [5, 60, 1440] + 600, never the default sort', () => {
    const r = addLead([5, 60, 1440], 600);
    assert.deepEqual([...r.list], [5, 60, 600, 1440]);
    assert.equal(r.error, null);
    assert.deepEqual([...addLead([], 30).list], [30]);
    assert.deepEqual([...addLead([9, 100], 25).list], [9, 25, 100], 'a text sort would put 100 before 25');
    assert.deepEqual([...addLead([60, 1440], 0).list], [0, 60, 1440]);
  });

  test('a duplicate is refused and the list stays: a custom 24 hours over the 1-day preset', () => {
    const list = [60, 1440];
    const r = addLead(list, leadOf('24', 'hours').minutes);
    assert.equal(r.error, 'duplicate');
    assert.deepEqual([...r.list], [60, 1440]);
  });

  test('the 11th is refused (tooMany); a stored list of 10 or more stays shown and can only be shortened', () => {
    const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    assert.equal(ten.length, LEAD_MAX_COUNT);
    const r = addLead(ten, 11);
    assert.equal(r.error, 'tooMany');
    assert.deepEqual([...r.list], ten);
    const eleven = [...ten, 11];
    assert.equal(addLead(eleven, 12).error, 'tooMany');
    assert.deepEqual([...addLead(eleven, 12).list], eleven, 'shown in full');
    assert.deepEqual([...removeLead(eleven, 11)], ten);
    assert.equal(addLead(removeLead(ten, 10), 11).error, null);
    assert.equal(addLead(ten, 5).error, 'duplicate', 'a duplicate is named before the cap');
  });

  test('a stored 0 is kept: it can be added and removed', () => {
    assert.deepEqual([...removeLead([0, 60], 0)], [60]);
    assert.deepEqual([...removeLead([0, 60], 5)], [0, 60], 'a value that is not in the list leaves it');
  });

  test('the results are frozen and the argument is never changed', () => {
    const list = Object.freeze([60]);
    const r = addLead(list, 5);
    assert.equal(Object.isFrozen(r), true);
    assert.equal(Object.isFrozen(r.list), true);
    assert.equal(Object.isFrozen(addLead(list, 60).list), true);
    assert.equal(Object.isFrozen(removeLead([60, 5], 5)), true);
    assert.deepEqual([...list], [60]);
    const plain = [60, 1440];
    removeLead(plain, 60);
    addLead(plain, 5);
    assert.deepEqual(plain, [60, 1440]);
  });

  test('a bad list or value is a TypeError naming the function', () => {
    for (const bad of [null, undefined, 'x', {}, [1.5], [-1], ['60']]) {
      assert.throws(() => addLead(bad, 5), /^TypeError: addLead: /);
      assert.throws(() => removeLead(bad, 5), /^TypeError: removeLead: /);
    }
    for (const m of [-1, 1.5, NaN, '5', null, undefined]) {
      assert.throws(() => addLead([], m), /^TypeError: addLead: m must be a non-negative safe integer$/, String(m));
      assert.throws(() => removeLead([], m), /^TypeError: removeLead: m must be a non-negative safe integer$/, String(m));
    }
  });
});

describe('controlValues: reminders (v1.4.1, item 5)', () => {
  test('a frozen copy of the view\'s cleaned list: a stored [1440, 60, 60] shows [60, 1440]', () => {
    const v = view({ reminders: [1440, 60, 60] });
    const values = controlValues(v);
    assert.deepEqual([...values.reminders], [60, 1440]);
    assert.equal(Object.isFrozen(values.reminders), true);
    assert.notEqual(values.reminders, v.reminders, 'a copy');
  });

  test('none, or a view object without the field, is empty', () => {
    assert.deepEqual([...controlValues(view({})).reminders], []);
    assert.deepEqual([...controlValues({ kind: 'task' }).reminders], []);
    assert.deepEqual([...controlValues({ reminders: 'x' }).reminders], []);
  });

  test('an untouched stored [1440, 60, 60] is never sent: the snapshot is the cleaned list', () => {
    const snapshot = { ...controlValues(view({ title: 'Alpha', due: '2026-12-24', reminders: [1440, 60, 60] })) };
    assert.deepEqual({ ...changedFields(snapshot, { ...snapshot }) }, {});
    assert.deepEqual({ ...changedFields(snapshot, { ...snapshot, title: 'Beta' }) }, { title: 'Beta' });
  });
});

describe('changedFields: the due time and reminders (v1.4.1, item 5)', () => {
  test('a task sends its dueTime when it differs, a clear is \'\', never a removal', () => {
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, dueTime: '14:00' }) }, { dueTime: '14:00' });
    const timed = { ...SNAP, dueTime: '14:00' };
    assert.deepEqual({ ...changedFields(timed, { ...timed, dueTime: '' }) }, { dueTime: '' });
    assert.deepEqual({ ...changedFields(timed, { ...timed }) }, {});
  });

  test('reminders are sent when they differ element by element, as a frozen new list', () => {
    const out = changedFields(SNAP, { ...SNAP, reminders: [30, 1440] });
    assert.deepEqual([...out.reminders], [30, 1440]);
    assert.equal(Object.isFrozen(out.reminders), true);
    const values = { ...SNAP, reminders: [60] };
    assert.notEqual(changedFields(SNAP, values).reminders, values.reminders, 'a copy');
    const stored = { ...SNAP, reminders: [60, 1440] };
    assert.deepEqual({ ...changedFields(stored, { ...stored, reminders: [60] }) }, { reminders: [60] }, 'a removal sends the new list');
    assert.deepEqual({ ...changedFields(stored, { ...stored, reminders: [] }) }, { reminders: [] }, 'clearing writes [], never a removal');
    assert.deepEqual({ ...changedFields(stored, { ...stored, reminders: [60, 1500] }) }, { reminders: [60, 1500] }, 'same length, one value differs');
    assert.deepEqual({ ...changedFields(stored, { ...stored, reminders: [60, 1440, 2880] }) }, { reminders: [60, 1440, 2880] });
  });

  test('equal lists that are different arrays send nothing (not compared by identity)', () => {
    const stored = { ...SNAP, reminders: [60, 1440] };
    assert.deepEqual({ ...changedFields(stored, { ...stored, reminders: [60, 1440] }) }, {});
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, reminders: [] }) }, {});
  });

  test('both kinds send reminders', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, reminders: [0] }) }, { reminders: [0] });
    assert.deepEqual({ ...changedFields(SNAP, { ...SNAP, reminders: [0] }) }, { reminders: [0] });
  });

  test('event to task sends only kind (the start is the due time, unchanged)', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, kind: 'task' }) }, { kind: 'task' });
  });

  test('a list the schema refuses is a TypeError naming changedFields and the field: [60, 60], [60, 5], [-1], [1.5], not an array', () => {
    for (const bad of [[60, 60], [60, 5], [-1], [1.5], ['60'], 'x', null, undefined, {}]) {
      assert.throws(() => changedFields(SNAP, { ...SNAP, reminders: bad }), /^TypeError: changedFields: values\.reminders must be a lead list$/, JSON.stringify(bad));
      assert.throws(() => changedFields({ ...SNAP, reminders: bad }, SNAP), /^TypeError: changedFields: snapshot\.reminders must be a lead list$/, JSON.stringify(bad));
    }
    const err = (() => { try { changedFields(SNAP, { ...SNAP, reminders: [7, 7, 'SECRET'] }); } catch (e) { return e; } return null; })();
    assert.ok(err instanceof TypeError);
    assert.doesNotMatch(err.message, /SECRET/);
  });
});

describe('taskTimeError (v1.4.1, item 5)', () => {
  const undated = Object.freeze({ ...SNAP, due: '' });

  test('a task with a time and no date is refused once the date or the time changed', () => {
    const want = { field: 'start', text: TASK_WORDS.timeNeedsDate };
    assert.deepEqual({ ...taskTimeError({ ...undated, dueTime: '09:30' }, undated) }, want, 'a new time with no date');
    assert.deepEqual({ ...taskTimeError({ ...SNAP, due: '', dueTime: '09:30' }, { ...SNAP, dueTime: '09:30' }) }, want, 'the date was cleared');
    const stored = { ...undated, dueTime: '09:30' };
    assert.deepEqual({ ...taskTimeError({ ...stored, dueTime: '10:00' }, stored) }, want, 'the stored time changed');
  });

  test('a time classic left on a date it cleared never blocks an untouched save (a title edit)', () => {
    const stored = { ...undated, dueTime: '09:30' };
    assert.equal(taskTimeError({ ...stored, title: 'Renamed' }, stored), null);
    assert.equal(taskTimeError({ ...stored }, stored), null);
  });

  test('a dated task, no time and an event are never refused', () => {
    assert.equal(taskTimeError({ ...SNAP, dueTime: '09:30' }, SNAP), null);
    assert.equal(taskTimeError({ ...undated }, undated), null);
    assert.equal(taskTimeError({ ...undated, dueTime: '' }, { ...undated, dueTime: '09:30' }), null, 'clearing the time is the way out');
    assert.equal(taskTimeError({ ...undated, kind: 'event', dueTime: '09:30' }, undated), null, 'an event has eventError');
  });

  test('the result is frozen; a bad argument is a TypeError naming taskTimeError', () => {
    assert.equal(Object.isFrozen(taskTimeError({ ...undated, dueTime: '09:30' }, undated)), true);
    assert.throws(() => taskTimeError(null, SNAP), /^TypeError: taskTimeError: values must be an object$/);
    assert.throws(() => taskTimeError(SNAP, undefined), /^TypeError: taskTimeError: snapshot must be an object$/);
    assert.throws(() => taskTimeError({ ...SNAP, dueTime: 5 }, SNAP), /^TypeError: taskTimeError: values\.dueTime must be a string$/);
  });
});

describe('createdLine (v2.0.0, O16): the Edit dialog\'s line', () => {
  const at = (y, mo, d, h = 12) => new Date(y, mo - 1, d, h).getTime();
  const today = '2026-12-19';

  test('the card\'s date form, with the year only when it is not today\'s', () => {
    assert.equal(createdLine(at(2026, 11, 28), today), 'Created Nov 28');
    assert.equal(createdLine(at(2025, 11, 28), today), 'Created Nov 28, 2025');
    assert.equal(createdLine(at(2027, 1, 2), today), 'Created Jan 2, 2027');
  });

  test('the same date as the card\'s "created" line, for every stamp the card dates', () => {
    for (const createdAt of [at(2026, 1, 1, 0), at(2026, 12, 19, 23), at(2024, 2, 29), at(1999, 12, 31), 0, 1]) {
      const card = cardModel(itemView({ id: 't_a', title: 'A', createdAt }, 0), { today, now: at(2026, 12, 19), showCreated: true }).created;
      assert.equal(createdLine(createdAt, today), card.replace('created ', 'Created '), String(createdAt));
    }
  });

  test('no line without a usable stamp; a today that is no string is a TypeError', () => {
    for (const createdAt of [null, undefined, '1757450000000', Number.NaN, Infinity, 8.64e15 + 1, {}]) assert.equal(createdLine(createdAt, today), '', String(createdAt));
    assert.throws(() => createdLine(at(2026, 1, 1), null), /^TypeError: createdLine: today must be a date string$/);
  });
});
