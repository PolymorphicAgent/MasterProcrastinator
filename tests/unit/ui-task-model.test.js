// Unit tests of src/ui/task-model.js (v1.3.7, item 8): everything the task dialog decides that needs no DOM. Pure, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): an untrimmed title compare in
// `changedFields` (a title with a trailing space counts as changed), a `titleError` that does not trim (a blank title passes), `topPlace` without the
// PLACE_IDS_MAX cap, `sizeOf` showing `1024 KB`, an untouched color sent (`changedFields` comparing with the first swatch instead of the snapshot).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PLACE_IDS_MAX, itemView } from '../../src/core/schema.js';
import { SWATCHES } from '../../src/theme/presets.js';
import { TASK_WORDS, changedFields, controlValues, sizeOf, titleError, topPlace } from '../../src/ui/task-model.js';

const view = (raw, index = 0) => itemView({ id: `t_${index}`, title: 'T', ...raw }, index);
const SNAP = Object.freeze({ title: 'Alpha', due: '2026-12-19', description: 'd', color: '#7c3aed' });

describe('importing the module in Node', () => {
  test('it loads with no document and exports what the dialog uses', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    for (const f of [sizeOf, controlValues, changedFields, titleError, topPlace]) assert.equal(typeof f, 'function');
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
    assert.equal(W.note, 'Ctrl+Enter to save');
    assert.equal(W.taskColor, 'Task color');
    assert.equal(W.titleNeeded, 'Give the task a title.');
    assert.equal(W.questionTitle, 'This task was deleted');
    assert.equal(W.questionText, 'Another tab deleted this task while you were editing it. Save your changes as a new task, or discard them.');
    assert.deepEqual([W.saveAsNew, W.discard], ['Save as new', 'Discard']);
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
      { title: 'Alpha', due: '2026-12-19', description: 'd', color: '#112233' });
  });

  test('no color is the first swatch; an empty title, due and description stay empty', () => {
    assert.deepEqual({ ...controlValues(view({ title: '' })) }, { title: '', due: '', description: '', color: SWATCHES[0].value });
  });

  test('an invalid stored due is the view\'s own (empty), so it is never sent', () => {
    assert.equal(controlValues(view({ due: '2026-02-30' })).due, '');
  });

  test('a short color is passed as it is (the control normalizes it, the dialog reads that back)', () => {
    assert.equal(controlValues(view({ color: '#abc' })).color, '#abc');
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
    const snapshot = { title: 'x', due: '', description: '', color: '#aabbcc' };
    assert.deepEqual({ ...changedFields(snapshot, { ...snapshot }) }, {});
    // an item with no color: the first swatch is the snapshot, so it is not sent either
    const none = { ...controlValues(view({})) };
    assert.deepEqual({ ...changedFields(none, { ...none }) }, {});
    assert.deepEqual({ ...changedFields(none, { ...none, color: SWATCHES[1].value }) }, { color: SWATCHES[1].value });
  });

  test('several fields at once; the result is frozen', () => {
    const out = changedFields(SNAP, { title: 'B', due: '', description: 'e', color: SNAP.color });
    assert.deepEqual({ ...out }, { title: 'B', due: '', description: 'e' });
    assert.equal(Object.isFrozen(out), true);
  });

  test('a bad snapshot or values is a TypeError naming changedFields and the field, never the value', () => {
    assert.throws(() => changedFields(null, SNAP), /^TypeError: changedFields: snapshot must be an object$/);
    assert.throws(() => changedFields(SNAP, undefined), /^TypeError: changedFields: values must be an object$/);
    assert.throws(() => changedFields({ ...SNAP, due: 5 }, SNAP), /^TypeError: changedFields: snapshot\.due must be a string$/);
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

describe('topPlace', () => {
  const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => view({}, from + i));

  test('the string ids in the order given, as `before`', () => {
    const place = topPlace(ids(3));
    assert.deepEqual({ ...place, before: [...place.before] }, { before: ['t_0', 't_1', 't_2'] });
    assert.equal(Object.isFrozen(place), true);
    assert.equal(Object.isFrozen(place.before), true);
  });

  test('an empty list gives an empty `before`', () => {
    assert.deepEqual([...topPlace([]).before], []);
  });

  test('a view without a string id is skipped', () => {
    const views = [itemView({ title: 'no id' }, 0), view({}, 1), itemView({ id: '', title: 'empty id' }, 2), { id: 5 }, null, view({}, 5)];
    assert.deepEqual([...topPlace(views).before], ['t_1', 't_5']);
  });

  test('at most PLACE_IDS_MAX ids: the first fifty', () => {
    assert.equal(PLACE_IDS_MAX, 50);
    const before = [...topPlace(ids(80)).before];
    assert.equal(before.length, 50);
    assert.equal(before[0], 't_0');
    assert.equal(before[49], 't_49');
    // id-less views do not use up the cap
    const mixed = [...Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? itemView({ title: 'x' }, i) : view({}, i)))];
    assert.equal(topPlace(mixed).before.length, 30);
    assert.equal(topPlace([...ids(10), ...mixed]).before.length, 40);
  });

  test('a non-array is a TypeError naming topPlace', () => {
    for (const bad of [null, undefined, {}, 'x']) assert.throws(() => topPlace(bad), /^TypeError: topPlace: views must be an array$/);
  });
});
