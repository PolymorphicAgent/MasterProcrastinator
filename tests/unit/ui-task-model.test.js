// Unit tests of src/ui/task-model.js (v1.3.7, item 8): everything the task dialog decides that needs no DOM. Pure, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): an untrimmed title compare in
// `changedFields` (a title with a trailing space counts as changed), a `titleError` that does not trim (a blank title passes), `sizeOf` showing `1024 KB`, an untouched color sent (`changedFields` comparing with the first swatch instead of the snapshot).
// v1.4.0 (item 7): the hidden event fields sent for a task (`changedFields` without the `values.kind === 'event'` guard); `kind` compared with the raw stored kind
// (a `kind: 'note'` item whose segment ends on Task sends `kind`); `startNeeded` checked on every save (a stored end-only event refused a title edit);
// `timeValue` that keeps the seconds; a location sent untrimmed.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { itemView } from '../../src/core/schema.js';
import { SWATCHES } from '../../src/theme/presets.js';
import { TASK_WORDS, changedFields, controlValues, eventError, sizeOf, timeValue, titleError } from '../../src/ui/task-model.js';

const view = (raw, index = 0) => itemView({ id: `t_${index}`, title: 'T', ...raw }, index);
const SNAP = Object.freeze({ title: 'Alpha', due: '2026-12-19', description: 'd', color: '#7c3aed', kind: 'task', dueTime: '', endTime: '', location: '' });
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
      { title: 'Alpha', due: '2026-12-19', description: 'd', color: '#112233', kind: 'task', dueTime: '', endTime: '', location: '' });
  });

  test('no color is the first swatch; an empty title, due and description stay empty', () => {
    assert.deepEqual({ ...controlValues(view({ title: '' })) }, { title: '', due: '', description: '', color: SWATCHES[0].value, kind: 'task', dueTime: '', endTime: '', location: '' });
  });

  test('an invalid stored due is the view\'s own (empty), so it is never sent', () => {
    assert.equal(controlValues(view({ due: '2026-02-30' })).due, '');
  });

  test('a short color is passed as it is (the control normalizes it, the dialog reads that back)', () => {
    assert.equal(controlValues(view({ color: '#abc' })).color, '#abc');
  });

  test('v1.4.0: an event gives its kind, times and location; a task\'s stored event fields are given too (hidden, never sent)', () => {
    assert.deepEqual({ ...controlValues(view({ kind: 'event', due: '2026-12-19', dueTime: '14:00', endTime: '16:00', location: 'Room 4' })) },
      { title: 'T', due: '2026-12-19', description: '', color: SWATCHES[0].value, kind: 'event', dueTime: '14:00', endTime: '16:00', location: 'Room 4' });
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
    const fresh = { title: '', due: '', description: '', color: SWATCHES[0].value, kind: 'task', dueTime: '', endTime: '', location: '' };
    const values = { ...fresh, title: ' Team sync ', due: '2026-12-19', kind: 'event' };
    assert.deepEqual({ ...changedFields(fresh, values) }, { title: 'Team sync', due: '2026-12-19', kind: 'event' });
    assert.deepEqual({ ...changedFields(fresh, { ...values, dueTime: '13:00', endTime: '14:00', location: ' Lab ' }) },
      { title: 'Team sync', due: '2026-12-19', kind: 'event', dueTime: '13:00', endTime: '14:00', location: 'Lab' });
  });

  test('a task sends no event field, even when its hidden event fields were changed', () => {
    const task = { ...SNAP, dueTime: '10:00', endTime: '11:00', location: 'Hall' };
    assert.deepEqual({ ...changedFields(task, { ...task, dueTime: '12:00', endTime: '', location: 'Elsewhere' }) }, {});
    assert.deepEqual({ ...changedFields(task, { ...task, dueTime: '12:00', location: 'Elsewhere', title: 'Beta' }) }, { title: 'Beta' });
  });

  test('event to task sends only kind: the event fields stay stored, whatever was typed', () => {
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, kind: 'task' }) }, { kind: 'task' });
    assert.deepEqual({ ...changedFields(EVSNAP, { ...EVSNAP, kind: 'task', dueTime: '', location: 'x' }) }, { kind: 'task' });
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
    const afterEventThenTask = { ...note, kind: 'event', dueTime: '10:00' };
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
