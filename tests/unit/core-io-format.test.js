// tests/unit/core-io-format.test.js (v1.2.5, part 3): the pure part of src/core/io.js (items 7 to 13 of the brief): what an export file is
// and which shapes are accepted (`recognizeFile`), what an import makes of each file item (`prepareImport`, classic's rules of
// js/triggers.js with v2's differences), identical content (`sameContent`), the tasks outcome of a Merge and of a Replace (`mergeList`,
// `replaceList`), the group outcomes (themes, tiles, defaults, settings, and the restore's four) and what an export writes for an item
// (`exportItems`). Nothing here reaches storage or a store: lists, files and records are written out below.
//
// Expectations are written out in the test (classic's rules, with the file that holds each one named in a comment), never read back
// from what the code did. The hold of an export is compared with classic's own `newExportHold`, loaded with `loadStore()`.
//
// Mutations this file must fail on (shown once in a scratch copy of src/core/io.js, never committed; the Log names them): `iconId`
// winning over `iconDataURL`; a bare reference kept without its record; markers stored; repeated ids kept; `storedTypeOf` trusting the
// label; `sameContent` comparing `updatedAt`; the equal-stamps case keeping the local item without a copy; copies not de-duplicated;
// copies appended at the end regardless of `completed`; Replace dropping local inline items; the particle max rule removed; unknown
// settings imported; theme copies taking the file's id; the export reading a non-file `iconId`; `blobToDataURL` dropping the last
// partial chunk; a chunk size that isn't a multiple of 3; markers ignored on replace; no de-duplication for fresh-id inserts;
// `mergeList` cloning local items; `patchTiles` fed the stored entries as they are; one placeholder for every file; the user's max
// from `settingsView`; a missing local record compared as nothing.
// v1.4.1 (item 1's core rows): a task's `dueTime` and `reminders` through the import and the export, the invalid stored values byte for byte.
// Mutations (scratch copy of src/core/io.js): a written item's `reminders` cleaned (sorted, de-duplicated) like `itemView` does (the invalid
// `reminders: [1440, 60, 60]` rows); `reminders` left out of `exportItems`' copy; a Merge conflict copy that drops `reminders`.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, describe, mock, test } from 'node:test';
import {
  ALIGN_BUDGET_CELLS, EXPORT_FORMAT, EXPORT_VERSION, IMPORTED_SUFFIX, TASKS_SIZE_LIMIT, blobToDataURL, canonicalJSON, combineSettingsPatches, describeLocalFiles,
  describeRecord, digestOf, exportFileName, exportHold, exportItems, filesOfPrepared, headOf, importDefaults, importSettings, importThemes,
  importTiles, isFilesDown, isFreshId, mergeList, plainPartOf, prepareImport, preparedContent, readBlobText, recognizeFile, recordDescriptor,
  replaceList, resetWork, restoreDefaults, restoreSettings, restoreThemes, restoreTiles, sameContent, storedTypeOf, userParticleMax, WORK,
} from '../../src/core/io.js';
import { isObj, parseJSON, patchTiles, tilesView } from '../../src/core/schema.js';
import { cleanImportedTheme } from '../../src/core/themeschema.js';
import { localDate } from '../../src/core/time.js';
import { loadStore } from '../helpers/store-vm.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const fixtureText = (file) => fs.readFileSync(new URL(file, FIXTURES), 'utf8');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG_BYTES = Buffer.from(PNG.split(',')[1], 'base64');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const textURL = (s, type = 'text/plain') => `data:${type};base64,${Buffer.from(s).toString('base64')}`;
const plain = (v) => JSON.parse(JSON.stringify(v));

/** Placeholder ids as the preview makes them: one `f_` id per file object, `t_` ids counted (item 11). */
function makeIds() {
  const map = new Map();
  let f = 0;
  let t = 0;
  return {
    fileId(file) {
      if (!map.has(file)) map.set(file, 'f_' + String(++f).padStart(12, '0'));
      return map.get(file);
    },
    taskId: () => 't_' + String(++t).padStart(12, '0'),
    map,
  };
}
const freshCounter = () => { let n = 0; return () => 't_fresh' + String(++n).padStart(4, '0'); };

async function prep(data, exists = []) {
  const result = await prepareImport(data, { recordExists: new Set(exists), newTaskId: freshCounter() });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}
const fileOf = (tasks, exists) => prep({ version: 1, tasks }, exists);

/** The items a Replace would write (the written form of each prepared item). */
function written(prepared, ids = makeIds()) {
  return replaceList(null, prepared.items, ids).list;
}

describe('constants and the dated name', () => {
  test('the frozen values', () => {
    assert.equal(EXPORT_FORMAT, 'master-procrastinator');
    assert.equal(EXPORT_VERSION, 2);
    assert.equal(IMPORTED_SUFFIX, ' (imported)');
    assert.equal(TASKS_SIZE_LIMIT, 4500000);
  });

  test('exportFileName is todo-list-<local date>.json: the names on both sides of local midnight differ by one day', () => {
    const midnight = new Date(2026, 11, 15, 0, 0, 1).getTime();
    const before = midnight - 2000;
    assert.equal(exportFileName(midnight), 'todo-list-2026-12-15.json');
    assert.equal(exportFileName(before), 'todo-list-2026-12-14.json');
    assert.equal(exportFileName(midnight), `todo-list-${localDate(midnight)}.json`);
    assert.throws(() => exportFileName('x'), { name: 'TypeError', message: /exportFileName/ });
  });
});

describe('canonicalJSON', () => {
  test('key order does not count, array order does, at every depth', () => {
    assert.equal(canonicalJSON({ b: 1, a: { d: [1, 2], c: null } }), canonicalJSON({ a: { c: null, d: [1, 2] }, b: 1 }));
    assert.notEqual(canonicalJSON({ a: [1, 2] }), canonicalJSON({ a: [2, 1] }));
    assert.equal(canonicalJSON({ b: 1, a: [true, 'x', { z: 1, y: 2 }] }), '{"a":[true,"x",{"y":2,"z":1}],"b":1}');
  });

  test('keys sort by UTF-16 code units; undefined keys are left out and an undefined array entry is null, like JSON.stringify', () => {
    assert.equal(canonicalJSON({ b: 1, B: 2, 'é': 3, a: undefined }), '{"B":2,"b":1,"é":3}');
    assert.equal(canonicalJSON([undefined, NaN]), '[null,null]');
  });

  test('a value nested 100,000 deep does not throw', () => {
    let deep = null;
    for (let i = 0; i < 100000; i++) deep = [deep];
    const text = canonicalJSON(deep);
    assert.equal(text.length, 100000 * 2 + 4);
    assert.throws(() => JSON.stringify(deep), RangeError, 'the check is only worth it if JSON.stringify gives up here');
  });
});

describe('storedTypeOf (§4.13: types outside the safe lists are stored as application/octet-stream)', () => {
  const head = (...bytes) => Uint8Array.from(bytes);
  const ascii = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
  test('a sniffed type wins over any label', () => {
    assert.equal(storedTypeOf('text/html', PNG_BYTES.subarray(0, 32)), 'image/png');
    assert.equal(storedTypeOf('', head(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
    assert.equal(storedTypeOf('application/x-evil', ascii('GIF89a......')), 'image/gif');
    assert.equal(storedTypeOf('text/plain', ascii('RIFF....WEBPVP8 ')), 'image/webp');
    assert.equal(storedTypeOf('', Uint8Array.from([0, 0, 0, 0x1c, ...ascii('ftypavif')])), 'image/avif');
    assert.equal(storedTypeOf('image/svg+xml', ascii('%PDF-1.4 ....')), 'application/pdf');
  });

  test('plain text keeps text/plain (parameters dropped); everything else downloads', () => {
    assert.equal(storedTypeOf('text/plain; charset=utf-8', ascii('hello')), 'text/plain');
    assert.equal(storedTypeOf('image/svg+xml', ascii('<svg/>')), 'application/octet-stream');
    assert.equal(storedTypeOf('text/html', ascii('<html>')), 'application/octet-stream');
    assert.equal(storedTypeOf('image/bmp', ascii('BM......')), 'application/octet-stream');
    assert.equal(storedTypeOf('image/png', ascii('<!doctype html>')), 'application/octet-stream', 'a PNG label the bytes do not back up');
    assert.equal(storedTypeOf('', ascii('anything')), 'application/octet-stream');
  });
});

describe('digestOf, headOf, blobToDataURL, readBlobText', () => {
  afterEach(() => mock.timers.reset());

  test('digestOf is the lowercase hex SHA-256 of the bytes; headOf the first 32', async () => {
    assert.equal(await digestOf(new Blob([PNG_BYTES])), sha(PNG_BYTES));
    assert.equal(await digestOf(new Blob([])), sha(Buffer.alloc(0)));
    const big = new Blob([Buffer.alloc(100, 7)]);
    assert.deepEqual([...(await headOf(big))], new Array(32).fill(7));
    assert.deepEqual([...(await headOf(new Blob(['ab'])))], [97, 98]);
  });

  test('digestOf rejects with NotSupportedError, never a TypeError, when crypto.subtle is missing', async () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
    try {
      await assert.rejects(digestOf(new Blob(['x'])), (err) => err.name === 'NotSupportedError' && !(err instanceof TypeError));
    } finally {
      Object.defineProperty(globalThis, 'crypto', real);
    }
  });

  test('blobToDataURL gives the written-out data URLs', async () => {
    assert.equal(await blobToDataURL(new Blob([PNG_BYTES], { type: 'image/png' })), PNG);
    assert.equal(await blobToDataURL(new Blob(['hi'])), 'data:application/octet-stream;base64,aGk=');
    assert.equal(await blobToDataURL(new Blob([])), 'data:application/octet-stream;base64,');
    assert.equal(await blobToDataURL(new Blob(['hello\n'], { type: 'text/plain' })), 'data:text/plain;base64,aGVsbG8K');
  });

  test('blobToDataURL across the chunk size (32,766 bytes): no "=" in the middle, the last partial chunk kept', async () => {
    for (const size of [32765, 32766, 32767, 100 * 1024, 32766 * 2 + 1, 32766 * 3 + 2]) {
      const bytes = Buffer.alloc(size);
      for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
      const url = await blobToDataURL(new Blob([bytes], { type: 'application/x-test' }));
      assert.equal(url, 'data:application/x-test;base64,' + bytes.toString('base64'), `size ${size}`);
    }
  });

  test('blobToDataURL: a deadline rejects with TimeoutError; a rejection passes through with its own name', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const never = { size: 10, type: '', arrayBuffer: () => new Promise(() => {}) };
    const pending = assert.rejects(blobToDataURL(never, { deadlineMs: 50 }), { name: 'TimeoutError' });
    mock.timers.tick(60);
    await pending;
    const broken = { size: 10, type: '', arrayBuffer: () => Promise.reject(Object.assign(new Error('x'), { name: 'NotReadableError' })) };
    await assert.rejects(blobToDataURL(broken), { name: 'NotReadableError' });
    const slow = { size: 10, type: '', text: () => new Promise(() => {}) };
    const slowRead = assert.rejects(readBlobText(slow, { deadlineMs: 20 }), { name: 'TimeoutError' });
    mock.timers.tick(30);
    await slowRead;
    assert.equal(await readBlobText(new Blob(['héllo'])), 'héllo');
  });
});

describe('exportHold against classic\'s newExportHold', () => {
  const classic = loadStore();
  const textOf = async (parts) => (await Promise.all(parts.map((p) => (typeof p === 'string' ? p : p.text())))).join('');
  const nonces = (list) => { let n = 0; return () => list[Math.min(n++, list.length - 1)]; };

  test('the port\'s parts and classic\'s join to the same text, which equals one JSON.stringify of the tree (a title that holds the nonce forces a retry)', async () => {
    const urls = ['data:text/plain;base64,YQ==', 'data:image/png;base64,Yg==', 'data:text/plain;base64,Yw=='];
    const build = (hold) => ({
      version: 1,
      exportedAt: 'x',
      tasks: [
        { id: 't_1', title: 'has the nonce aa_ inside', iconDataURL: hold(urls[0]), attachments: [{ name: 'b', dataURL: hold(urls[1]) }] },
        { id: 't_2', title: 'two', attachments: [{ name: 'c', dataURL: hold(urls[2]) }, { name: 'plain', dataURL: hold(7) }] },
      ],
    });
    const mine = exportHold(nonces(['aa_', 'bb_']));
    const myText = await textOf(mine.parts(build((u) => mine.hold(u))));
    classic.sandbox.__n = nonces(['aa_', 'bb_']);
    const theirs = classic.run('newExportHold(__n)');
    const classicText = await textOf(theirs.parts(build((u) => theirs.hold(u))));
    const direct = JSON.stringify(build((u) => u), null, 2);
    assert.equal(myText, direct);
    assert.equal(classicText, direct);
  });

  test('with nothing held parts is one string; an empty nonce is skipped; it gives up after 8 attempts', () => {
    const hold = exportHold();
    assert.deepEqual(hold.parts({ a: 1 }), [JSON.stringify({ a: 1 }, null, 2)]);
    const stuck = exportHold(() => '');
    const tree = { a: stuck.hold('data:x;base64,') };
    assert.throws(() => stuck.parts(tree), /could not be put together/);
  });
});

describe('recognizeFile (item 8)', () => {
  // Written out: the accepted fixtures and their shape; every other v1-*/v2-* fixture is a seed file or a bug shape and is refused.
  const ACCEPTED = {
    'v1-bug-b08-import.json': 'v1',
    'v1-export-0fdc3ed-edits.json': 'v1',
    'v1-export-4ec1bc9-newest-first.json': 'v1',
    'v1-export-9b0bbe2-head.json': 'v1',
    'v1-export-fb25c75-initial.json': 'v1',
    'v1-export-markers.json': 'v1',
    'v1-export-unknown-fields.json': 'v1',
    'v1-hostile-files.json': 'v1',
    'v1-hostile-proto.json': 'v1',
    'v2-classic11-export.json': 'v1',
    'v2-export-v2.json': 'v2',
  };

  test('every v1-* and v2-* fixture: the accepted ones with their shape, every other one unknown-format', () => {
    const files = fs.readdirSync(FIXTURES).filter((f) => /^v[12]-.*\.json$/.test(f)).sort();
    for (const file of files) {
      const r = recognizeFile(fixtureText(file));
      if (Object.hasOwn(ACCEPTED, file)) {
        assert.equal(r.ok, true, file);
        assert.equal(r.shape, ACCEPTED[file], file);
        assert.ok(Array.isArray(r.data.tasks), file);
      } else {
        assert.deepEqual(r, { ok: false, reason: 'unknown-format' }, file);
      }
    }
    for (const file of Object.keys(ACCEPTED)) assert.ok(files.includes(file), `${file} exists`);
  });

  test('the refused formats each have their reason', () => {
    const reason = (text) => recognizeFile(text).reason;
    assert.equal(reason('{not json'), 'not-json');
    assert.equal(reason(''), 'not-json');
    assert.equal(reason('[]'), 'unknown-format');
    assert.equal(reason('"text"'), 'unknown-format');
    assert.equal(reason('null'), 'unknown-format');
    assert.equal(reason(JSON.stringify({ format: 'mp-backup', version: 1, keys: { 'mp.reminders': '{}', 'mp.classic': '1', 'hw.schema': '9', 'hw.tasks': '[]' } })), 'mp-backup');
    assert.equal(reason(JSON.stringify({ type: 'mp-theme', version: 1, theme: {} })), 'mp-theme');
    assert.equal(reason(JSON.stringify({ rawExport: 1, exportedAt: 'x', keys: { 'hw.tasks': '[1' } })), 'raw-export');
    assert.equal(reason(JSON.stringify({ format: 'master-procrastinator', version: 3, tasks: [] })), 'newer-version');
    assert.equal(reason(JSON.stringify({ format: 'master-procrastinator', version: 99999999999, tasks: 'x' })), 'newer-version');
    assert.equal(reason(JSON.stringify({ format: 'master-procrastinator', version: 2, tasks: 'x' })), 'unknown-format');
    assert.equal(reason(JSON.stringify({ format: 'master-procrastinator', version: 1, tasks: [] })), 'unknown-format');
    assert.equal(reason(JSON.stringify({ format: 'other', version: 1, tasks: [] })), 'unknown-format');
    assert.equal(reason(JSON.stringify({ tasks: [] })), 'unknown-format');
    assert.equal(reason(JSON.stringify({ version: 2, tasks: [] })), 'unknown-format');
    assert.equal(recognizeFile(JSON.stringify({ version: 1, tasks: [], whatever: 1 })).shape, 'v1');
    assert.equal(recognizeFile(JSON.stringify({ format: 'master-procrastinator', version: 2, tasks: [] })).shape, 'v2');
    assert.throws(() => recognizeFile(5), { name: 'TypeError', message: /recognizeFile/ });
  });

  test('a reserved key never reaches a prototype', () => {
    const r = recognizeFile('{"version":1,"tasks":[],"__proto__":{"polluted":1},"constructor":{"x":1}}');
    assert.equal(r.ok, true);
    assert.equal(Object.getPrototypeOf(r.data), Object.prototype);
    assert.equal(r.data.polluted, undefined);
    assert.equal(Object.hasOwn(r.data, 'constructor'), false);
  });
});

describe('prepareImport (item 9): classic\'s rules of js/triggers.js', () => {
  test('a string iconDataURL wins over iconId: a new file, the iconId key\'s place, inline fields gone (js/triggers.js: the icon branch)', async () => {
    const p = await fileOf([{ id: 't_1', title: 'x', iconId: 'f_stale', iconDataURL: PNG, iconName: 'red.png', iconType: 'image/png', attachments: [] }], ['f_stale']);
    const [item] = written(p);
    assert.deepEqual(Object.keys(item), ['id', 'title', 'iconId', 'attachments']);
    assert.equal(item.iconId, 'f_000000000001', 'a new record, not the file\'s own id');
    assert.deepEqual(p.items[0].icon.file.name, 'red.png');
    assert.equal(p.items[0].icon.type, 'file');
    assert.equal(p.items[0].files[0].sha, sha(PNG_BYTES));
  });

  test('the icon\'s name is iconName when a non-empty string, else "icon"; its label iconType, else the decoded blob\'s type', async () => {
    const p = await fileOf([
      { id: 't_1', iconDataURL: PNG },
      { id: 't_2', iconDataURL: PNG, iconName: 7, iconType: ['x'] },
      { id: 't_3', iconDataURL: textURL('hello'), iconName: '', iconType: 'text/plain' },
    ]);
    assert.deepEqual(p.items.map((i) => [i.icon.file.name, i.icon.file.type]), [['icon', 'image/png'], ['icon', 'image/png'], ['icon', 'text/plain']]);
    assert.equal(p.items[0].icon.file, p.items[1].icon.file, 'one record for files with one sha, type and name');
    assert.equal(p.items[2].icon.file.type, 'text/plain');
  });

  test('a bare iconId is kept only when it is a file id whose record exists; null stays null; an absent key stays absent', async () => {
    const p = await fileOf([
      { id: 't_1', iconId: 'f_here' },
      { id: 't_2', iconId: 'f_gone' },
      { id: 't_3', iconId: 'not-a-file-id' },
      { id: 't_4', iconId: null },
      { id: 't_5' },
      { id: 't_6', iconId: 5 },
      { id: 't_7', iconId: '' },
    ], ['f_here', 'not-a-file-id']);
    const items = written(p);
    assert.equal(items[0].iconId, 'f_here');
    assert.equal(Object.hasOwn(items[1], 'iconId'), false);
    assert.equal(Object.hasOwn(items[2], 'iconId'), false, 'a record for a non-file id counts for nothing');
    assert.equal(items[3].iconId, null);
    assert.equal(Object.hasOwn(items[4], 'iconId'), false);
    assert.equal(Object.hasOwn(items[5], 'iconId'), false);
    assert.equal(Object.hasOwn(items[6], 'iconId'), false);
  });

  test('markers and inline fields are gone; markers are counted per file item; the prepared item keeps them for the comparison only', async () => {
    const p = await prep(JSON.parse(fixtureText('v1-export-markers.json')));
    assert.equal(p.markers, 2);
    const items = written(p);
    for (const item of items) {
      for (const k of ['iconOmitted', 'iconDataURL', 'iconName', 'iconType']) assert.equal(Object.hasOwn(item, k), false, k);
      for (const a of item.attachments) assert.deepEqual(Object.keys(a), ['id', 'name', 'type']);
    }
    assert.equal(items[0].attachments.length, 1, 'only kept.txt is stored; left-out.txt was a marker');
    assert.equal(items[0].attachments[0].name, 'kept.txt');
    assert.equal(items[1].iconId, null);
    assert.deepEqual(items[1].attachments, []);
    assert.equal(p.items[0].hasMarker, true);
    assert.equal(p.items[2].hasMarker, false);
    assert.deepEqual(p.items[0].icon, { type: 'marker' });
  });

  test('attachments are rebuilt as { id, name, type } in that key order; names and types only as non-empty strings', async () => {
    const p = await fileOf([{
      id: 't_1',
      attachments: [
        { name: 'a.txt', type: 'text/plain', dataURL: textURL('a'), extra: 1 },
        { id: 'f_ref', name: 5, type: ['x'], note: 'dropped' },
        { id: 'f_ref2' },
        { dataURL: textURL('b'), name: '', type: '' },
        { id: 'f_nope', name: 'gone' },
        'not an object',
        null,
        { name: 'neither', type: 'text/plain' },
        { name: 'm.txt', type: 'text/plain', omitted: true },
      ],
    }], ['f_ref', 'f_ref2']);
    const [item] = written(p);
    assert.deepEqual(item.attachments, [
      { id: 'f_000000000001', name: 'a.txt', type: 'text/plain' },
      { id: 'f_ref', name: 'file', type: '' },
      { id: 'f_ref2', name: 'file', type: '' },
      { id: 'f_000000000002', name: 'file', type: 'text/plain' },
    ]);
    assert.deepEqual(Object.keys(item.attachments[0]), ['id', 'name', 'type']);
    assert.equal(p.markers, 1);
  });

  test('a dataURL beside an id: the dataURL wins (v1-export-unknown-fields.json, "both.txt")', async () => {
    const p = await prep(JSON.parse(fixtureText('v1-export-unknown-fields.json')), ['f_unkkept']);
    const items = written(p);
    const atts = items[2].attachments;
    assert.deepEqual(atts.map((a) => a.name), ['inline.txt', 'kept.txt', 'no-type.png', 'both.txt']);
    assert.deepEqual(atts[1], { id: 'f_unkkept', name: 'kept.txt', type: 'text/plain' });
    assert.equal(atts[2].type, 'image/png', 'a missing type is the blob\'s own, and the bytes are a PNG');
    assert.equal(Object.hasOwn(items[1], 'iconName'), false, 'icon fields without a data URL are deleted');
    assert.equal(items[1].iconId, null);
    assert.equal(Object.hasOwn(items[4], 'attachments'), true, 'an absent attachments key is set (as []) like classic');
    assert.deepEqual(items[4].attachments, []);
    assert.deepEqual(items[0].nested, { deep: [1, 2, { x: null }] }, 'unknown fields keep their values');
    assert.deepEqual(Object.keys(items[0]), ['id', 'title', 'due', 'description', 'color', 'completed', 'createdAt', 'priority', 'tags', 'nested', 'iconId', 'attachments']);
  });

  test('ids: a non-empty string that no earlier item had is kept; empty, absent, non-string and repeated ones are new, in the id key\'s place or appended', async () => {
    const p = await fileOf([
      { id: 't_same', title: 'first' },
      { title: 'no id' },
      { id: '', title: 'empty' },
      { id: 42, title: 'number' },
      { id: 't_same', title: 'repeat' },
      { title: 'id last', id: 't_last' },
    ]);
    const items = written(p);
    assert.deepEqual(items.map((i) => i.id), ['t_same', 't_fresh0001', 't_fresh0002', 't_fresh0003', 't_fresh0004', 't_last']);
    assert.deepEqual(Object.keys(items[1]), ['title', 'attachments', 'id'], 'appended, after attachments, as classic');
    assert.deepEqual(Object.keys(items[2]), ['id', 'title', 'attachments'], 'an empty id is replaced in its place');
    assert.deepEqual(p.items.map(isFreshId), [false, true, true, true, true, false]);
    const q = await fileOf([{ id: 't_x' }, { id: 't_y' }]);
    assert.deepEqual(q.items.map(isFreshId), [false, false]);
    const keys = new Set(Object.getOwnPropertyNames(items[1]));
    assert.equal(keys.has('fresh'), false, 'the mark is never a key');
  });

  test('no stamp is added or changed; unknown fields and values stay; non-object entries are counted in invalid', async () => {
    const p = await fileOf([{ id: 't_1', title: 'a', completedAt: 5, updatedAt: 7, kind: 'note', importedFrom: 't_o', futureField: [1] }, null, 3, 'x', [1]]);
    assert.equal(p.invalid, 4);
    const [item] = written(p);
    assert.deepEqual(item, { id: 't_1', title: 'a', completedAt: 5, updatedAt: 7, kind: 'note', importedFrom: 't_o', futureField: [1], attachments: [] });
  });

  test('an undecodable data URL ends the call with the sorted indexes of every entry that has one; nothing is prepared', async () => {
    const result = await prepareImport({ tasks: [
      { id: 't_0', attachments: [{ dataURL: textURL('ok') }] },
      { id: 't_1' },
      { id: 't_2', iconDataURL: 'no-comma' },
      { id: 't_3' },
      { id: 't_4', attachments: [{ name: 'a', dataURL: 'data:text/plain;base64,@@@' }, { name: 'b', dataURL: 'data:text/plain,%zz' }] },
    ] }, { recordExists: new Set() });
    assert.deepEqual(result, { ok: false, reason: 'unreadable-file', at: [2, 4] });
  });

  test('an item nested 100,000 deep (parseJSON accepts it, JSON.stringify throws) is unreadable, not a throw', async () => {
    const text = '{"version":1,"tasks":[{"id":"t_a","title":"ok"},{"id":"t_deep","x":' + '['.repeat(100000) + ']'.repeat(100000) + '}]}';
    const recognized = recognizeFile(text);
    assert.equal(recognized.ok, true);
    assert.throws(() => JSON.stringify(recognized.data.tasks[1]), RangeError);
    const result = await prepareImport(recognized.data, { recordExists: new Set() });
    assert.deepEqual(result, { ok: false, reason: 'unreadable-file', at: [1] });
  });

  test('files with the same sha, stored type and name are one record; another name makes two', async () => {
    const p = await fileOf([
      { id: 't_1', iconDataURL: PNG, iconName: 'dot.png', attachments: [{ name: 'dot.png', type: 'image/png', dataURL: PNG }, { name: 'copy.png', type: 'image/png', dataURL: PNG }] },
      { id: 't_2', attachments: [{ name: 'dot.png', type: 'image/png', dataURL: PNG }] },
    ]);
    assert.equal(p.items[0].files.length, 2);
    assert.equal(p.items[0].icon.file, p.items[0].attachments[0].file);
    assert.notEqual(p.items[0].attachments[0].file, p.items[0].attachments[1].file);
    assert.equal(p.items[1].files[0], p.items[0].files[0]);
    const ids = makeIds();
    const items = written(p, ids);
    assert.equal(items[0].iconId, items[0].attachments[0].id);
    assert.notEqual(items[0].attachments[0].id, items[0].attachments[1].id);
    assert.equal(filesOfPrepared(p.items).length, 2);
  });

  test('hostile files get the stored type of their bytes and the Blob is re-wrapped with it (v1-hostile-files.json)', async () => {
    const p = await prep(JSON.parse(fixtureText('v1-hostile-files.json')));
    const byName = new Map();
    for (const item of p.items) for (const f of item.files) byName.set(f.name, f);
    assert.equal(byName.get('page.html').type, 'application/octet-stream');
    assert.equal(byName.get('image.svg').type, 'application/octet-stream');
    assert.equal(byName.get('icon.svg').type, 'application/octet-stream');
    assert.equal(byName.get('icon.html').type, 'application/octet-stream');
    assert.equal(byName.get('looks-like-png.png').type, 'application/octet-stream', 'a PNG label over HTML bytes');
    assert.equal(byName.get('..\\..\\Windows\\System32\\evil.html').type, 'application/octet-stream', 'a hostile name is kept as a name');
    for (const f of byName.values()) assert.equal(f.blob.type, f.type, `the Blob's own type is the stored type: ${f.name}`);
    const names = written(p).flatMap((i) => i.attachments.map((a) => [a.name, a.type]));
    assert.deepEqual(names.find(([n]) => n === 'page.html'), ['page.html', 'application/octet-stream']);
  });

  test('a PNG, a PDF and plain text keep their types (v1-export-fb25c75-initial.json)', async () => {
    const p = await prep(JSON.parse(fixtureText('v1-export-fb25c75-initial.json')));
    const [item] = written(p);
    assert.deepEqual(item.attachments.map((a) => a.type), ['application/pdf', 'text/plain']);
    assert.equal(p.items[0].icon.file.type, 'image/png');
    assert.equal(p.items[0].icon.file.blob.type, 'image/png');
  });

  test('every accepted fixture prepares: stored items hold no marker, no inline field and only { id, name, type } references', async () => {
    const files = fs.readdirSync(FIXTURES).filter((f) => /^v[12]-.*\.json$/.test(f)).sort();
    let seen = 0;
    for (const file of files) {
      const r = recognizeFile(fixtureText(file));
      if (!r.ok) continue;
      const p = await prepareImport(r.data, { recordExists: new Set(['f_ref', 'f_exatt001', 'f_exatt002', 'f_cefile03']), newTaskId: freshCounter() });
      assert.equal(p.ok, true, file);
      seen++;
      for (const item of written(p)) {
        for (const k of ['iconOmitted', 'iconDataURL', 'iconName', 'iconType']) assert.equal(Object.hasOwn(item, k), false, `${file}: ${k}`);
        assert.ok(Array.isArray(item.attachments), file);
        for (const a of item.attachments) assert.deepEqual(Object.keys(a), ['id', 'name', 'type'], file);
        assert.doesNotThrow(() => JSON.stringify(item), file);
      }
    }
    assert.equal(seen, 11);
  });

  test('v1 files have none of the v2 members; v2-export-v2.json has them all', async () => {
    const v1 = await prep(JSON.parse(fixtureText('v1-export-markers.json')));
    assert.deepEqual([v1.tiles, v1.defaults, v1.themes, v1.settings], [null, null, null, null]);
    const v2 = await prep(JSON.parse(fixtureText('v2-export-v2.json')));
    assert.equal(v2.items.length, 6);
    assert.deepEqual(v2.tiles.colors, ['#6D28D9', '#ef4444']);
    assert.equal(v2.tiles.icons.length, 2);
    assert.equal(v2.tiles.invalid, 0);
    assert.equal(v2.tiles.icons[0].sha, v2.items[0].icon.file.sha, 'the first tile icon has the first task\'s bytes');
    assert.deepEqual([v2.defaults.color, v2.defaults.icon.type, v2.defaults.icon.name], ['#10b981', 'image/gif', 'icon']);
    assert.equal(v2.themes.list.length, 4);
    assert.equal(v2.themes.invalid, 0);
    assert.equal(Object.hasOwn(v2.themes.list[2].vars, '--bg'), false, 'the url(...) var is not stored');
    assert.equal(v2.themes.list[2].vars['--future-ok'], '#123456');
    assert.equal(v2.settings.view, 'list');
    assert.equal(v2.markers, 1);
  });

  test('the v2 members: invalid entries are counted, equal icons are one, colors de-duplicate case-insensitively, wrong types are "not in the file"', async () => {
    const p = await prep({
      version: 1,
      tasks: [],
      tiles: { colors: ['#ABCDEF', '#abcdef', 'red', 5, '#123'], icons: [5, 'no-comma', PNG, PNG, { x: 1 }] },
      defaults: { color: 'blue', icon: 'bad' },
      themes: [null, { id: '' }, { id: 't1', name: 'T', vars: { '--bg': '#fff', '--text': 'red' } }, 'x'],
      settings: ['not an object'],
    });
    assert.deepEqual(p.tiles.colors, ['#ABCDEF', '#123']);
    assert.equal(p.tiles.icons.length, 1);
    assert.equal(p.tiles.invalid, 3);
    assert.deepEqual([p.defaults.color, p.defaults.icon], [null, null]);
    assert.equal(p.themes.list.length, 1);
    assert.equal(p.themes.invalid, 3);
    assert.deepEqual(p.themes.list[0].vars, { '--bg': '#fff' });
    assert.equal(p.settings, null);
    const q = await prep({ version: 1, tasks: [], tiles: 'x', defaults: [1], themes: {}, settings: null });
    assert.deepEqual([q.tiles, q.defaults, q.themes, q.settings], [null, null, null, null]);
  });

  test('argument mistakes are TypeErrors naming the function', async () => {
    await assert.rejects(prepareImport({ tasks: 'x' }, { recordExists: new Set() }), { name: 'TypeError', message: /prepareImport/ });
    await assert.rejects(prepareImport({ tasks: [] }, { recordExists: [] }), { name: 'TypeError', message: /prepareImport/ });
    await assert.rejects(prepareImport({ tasks: [] }), { name: 'TypeError', message: /prepareImport/ });
  });
});

// ---------- identical content ----------

describe('sameContent (item 10)', () => {
  const file = (name, type, hash, entry) => ({ name, type, sha: hash, ...(entry ? { entry } : {}) });
  const content = (icon, attachments = [], plainPart = 'P') => ({ plain: plainPart, icon, attachments });
  const png = file('a.png', 'image/png', 'h1');
  const txt = file('a.txt', 'text/plain', 'h2');
  const marker = (name, type) => ({ omitted: true, name, type });
  const missing = (name, type) => ({ missing: true, name, type });

  test('an export of a local item compares equal to the local item', () => {
    const local = content(png, [txt]);
    assert.equal(sameContent(content({ ...png }, [{ ...txt }]), local), true);
  });

  test('plain parts: equal strings only; the files decide the rest', () => {
    assert.equal(sameContent(content(null, [], 'A'), content(null, [], 'B')), false);
    assert.equal(sameContent(content(null, [], 'A'), content(null, [], 'A')), true);
    assert.equal(sameContent(content(png), content(file('a.png', 'image/png', 'other'))), false, 'another digest');
    assert.equal(sameContent(content(png), content(file('b.png', 'image/png', 'h1'))), false, 'another name');
    assert.equal(sameContent(content(png), content(file('a.png', 'image/gif', 'h1'))), false, 'another type');
  });

  test('a marker equals a file with its name and type, and not one with another name', () => {
    const local = content(null, [file('rec-name.txt', 'text/plain', 'h2', { name: 'a.txt', type: 'text/plain' })]);
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain')]), local), true);
    assert.equal(sameContent(content(null, [marker('b.txt', 'text/plain')]), local), false);
    assert.equal(sameContent(content(null, [marker('a.txt', 'image/png')]), local), false);
  });

  // Changes on purpose in v1.2.5 (integrate): an `iconOmitted` against no icon was pinned as different; the twice-merge rule of §4.13 needs
  // it equal (a marker carries no file, and its first import stored none), so the second Merge of a marker file adds no conflict copy.
  test('an iconOmitted equals any local stored icon (a missing one too) and no icon (a marker carries no file); no icon equals a missing one', () => {
    assert.equal(sameContent(content({ omitted: true }), content(png)), true);
    assert.equal(sameContent(content({ omitted: true }), content({ missing: true })), true);
    assert.equal(sameContent(content({ omitted: true }), content(null)), true);
    assert.equal(sameContent(content(null), content({ missing: true })), true);
    assert.equal(sameContent(content(null), content(png)), false);
    assert.equal(sameContent(content(png), content(null)), false);
    assert.equal(sameContent(content({ omitted: true }), content({ unreadable: true })), false);
  });

  test('an attachment marker that matches nothing in its place stands for nothing; a local file it does not match still differs', () => {
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain')]), content(null, [])), true, 'a marker against no attachment');
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain'), { ...txt }]), content(null, [txt])), true, 'a leading marker, dropped by the first import');
    assert.equal(sameContent(content(null, [{ ...txt }, marker('a.txt', 'text/plain')]), content(null, [txt])), true, 'a trailing marker');
    assert.equal(sameContent(content(null, [marker('b.txt', 'text/plain')]), content(null, [txt])), false, 'another name stays different');
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain')]), content(null, [txt, txt])), false, 'a leftover local file');
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain'), { ...txt }]), content(null, [])), false, 'a file with no local one');
  });

  test('a missing local record (and a non-file-id reference) equals a marker with its entry\'s name and type, also equals no entry at all, and differs from another name', () => {
    const local = content(null, [missing('gone.txt', 'text/plain')]);
    assert.equal(sameContent(content(null, [marker('gone.txt', 'text/plain')]), local), true, 'a files-off export wrote a marker');
    assert.equal(sameContent(content(null, []), local), true, 'a files-on export left it out');
    // Changes on purpose in v1.2.5 fix loop 1 (FX5-2): the lists are aligned, so a marker that names no local entry stands for nothing and a
    // missing entry no marker names stands for nothing too (it was "differs"; the file's own entry is then left out as item 9 drops it).
    assert.equal(sameContent(content(null, [marker('other.txt', 'text/plain')]), local), true);
    assert.equal(sameContent(content(null, [file('x', 'text/plain', 'h')]), local), false);
    const mixed = content(null, [missing('gone.txt', 'text/plain'), txt]);
    assert.equal(sameContent(content(null, [marker('gone.txt', 'text/plain'), { ...txt }]), mixed), true);
    assert.equal(sameContent(content(null, [{ ...txt }]), mixed), true);
  });

  // (fix loop 1, FX5-2) The attachment lists are aligned, not walked one entry ahead. Mutation: the greedy walk of 635634a (a marker is consumed
  // unless the very next imported entry is the file its local entry stands for).
  test('alignment: repeated markers before a file, a marker beside two equal local files, a dangling local entry before a marker', () => {
    const S = { ...file('image.png', 'image/png', 'S') };
    const localS = file('image.png', 'image/png', 'S', { name: 'image.png', type: 'image/png' });
    const m = marker('image.png', 'image/png');
    assert.equal(sameContent(content(null, [m, m, S]), content(null, [localS])), true, 'two markers and a file, against what the first import stored');
    assert.equal(sameContent(content(null, [m, S]), content(null, [localS, localS])), true, 'the marker stands for the first local file');
    assert.equal(sameContent(content(null, [m, m, S]), content(null, [localS, localS])), true, 'one marker for the first, one for nothing');
    assert.equal(sameContent(content(null, [m, S]), content(null, [localS, localS, localS])), false, 'a local file nothing stands for');
    assert.equal(sameContent(content(null, [S, S]), content(null, [localS])), false, 'a file with no local one');
    const B = file('B.txt', 'text/plain', 'b', { name: 'B.txt', type: 'text/plain' });
    assert.equal(sameContent(content(null, [marker('B.txt', 'text/plain')]), content(null, [missing('A.txt', 'text/plain'), B])), true, 'a missing entry no marker names stands for nothing');
    assert.equal(sameContent(content(null, [marker('A.txt', 'text/plain')]), content(null, [missing('A.txt', 'text/plain'), B])), false, 'B has no partner');
    assert.equal(sameContent(content(null, [marker('A.txt', 'text/plain'), marker('B.txt', 'text/plain')]), content(null, [missing('A.txt', 'text/plain'), B])), true);
  });

  test('alignment: a local marker (bytes that cannot be read) pairs with a marker of its name only; unreadable pairs with nothing; huge lists differ', () => {
    const lost = { omitted: true, name: 'a.txt', type: 'text/plain' };
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain')]), content(null, [lost])), true);
    assert.equal(sameContent(content(null, [marker('b.txt', 'text/plain')]), content(null, [lost])), false);
    assert.equal(sameContent(content(null, []), content(null, [lost])), false);
    assert.equal(sameContent(content(null, [{ unreadable: true }, marker('a.txt', 'text/plain')]), content(null, [txt])), false);
    // past the table limit the lists count as different content (a conflict copy is the safe answer)
    const many = Array.from({ length: 1100 }, () => ({ ...txt }));
    assert.equal(sameContent(content(null, many), content(null, many.map((d) => ({ ...d })))), false);
    const some = Array.from({ length: 900 }, () => ({ ...txt }));
    assert.equal(sameContent(content(null, some), content(null, some.map((d) => ({ ...d })))), true);
  });

  test('lists have the same length after that; an unreadable inline file equals nothing; a non-object takes no place', () => {
    assert.equal(sameContent(content(null, [txt, txt]), content(null, [txt])), false);
    assert.equal(sameContent(content(null, [txt]), content(null, [txt, txt])), false);
    assert.equal(sameContent(content(null, [{ unreadable: true }]), content(null, [{ unreadable: true }])), false);
    assert.equal(sameContent(content(null, [{ ...txt }]), content(null, [{ unreadable: true }])), false);
    assert.equal(sameContent(content(null, [marker('a.txt', 'text/plain')]), content(null, [{ unreadable: true }])), false);
  });

  test('plainPartOf: updatedAt and importedFrom don\'t count, an unknown field does, key order never', () => {
    const a = { id: 't_1', title: 'x', updatedAt: 1, importedFrom: 't_0', iconId: 'f_a', attachments: [{ id: 'f_b' }], z: 1, a: [1] };
    const b = { a: [1], z: 1, title: 'x', id: 't_2', updatedAt: 99 };
    assert.equal(plainPartOf(a), plainPartOf(b));
    assert.notEqual(plainPartOf(a), plainPartOf({ ...b, futureField: 1 }));
    assert.notEqual(plainPartOf(a), plainPartOf({ ...b, title: 'y' }));
  });
});

/** A real Blob whose bytes can't be read (its head and its whole read reject), as a failing disk gives one. */
function brokenBlob() {
  const reject = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotReadableError' }));
  const blob = new Blob(['x']);
  blob.slice = () => ({ arrayBuffer: reject });
  blob.arrayBuffer = reject;
  return blob;
}

describe('descriptors of local files and the prepared side', () => {
  const recs = new Map([
    ['f_icon00000001', { name: 'icon.png', type: 'image/png', blob: new Blob([PNG_BYTES], { type: 'image/png' }) }],
    ['f_att000000001', { name: 'note.txt', type: 'text/plain', blob: new Blob(['note'], { type: 'text/plain' }) }],
    ['f_html00000001', { name: 'page.html', type: 'text/html', blob: new Blob(['<b>x</b>'], { type: 'text/html' }) }],
    ['f_bad000000001', { name: 'bad.txt', type: 'text/plain', blob: brokenBlob() }],
    ['f_noblob000001', { name: 'n', type: 't' }],
  ]);
  // (a record whose blob isn't a Blob is a dangling reference: `recordDescriptor` gives null)
  const readRecord = async (id) => recs.get(id);

  test('a stored icon and attachments: the record\'s name and stored type, a missing record, an unreadable one, a non-file id', async () => {
    const d = await describeLocalFiles({
      iconId: 'f_icon00000001',
      attachments: [
        { id: 'f_att000000001', name: 'entry-name.txt', type: 'text/plain' },
        { id: 'f_html00000001', name: 'p.html', type: 'text/html' },
        { id: 'f_none0000001', name: 'gone.txt', type: 'text/plain' },
        { id: 'f_bad000000001', name: 'bad.txt', type: 'text/plain' },
        { id: 'not-a-file-id', name: 'odd', type: 'x' },
        { id: 'f_noblob000001', name: 'n', type: 't' },
        'str',
        { name: 'neither' },
      ],
    }, readRecord);
    assert.deepEqual(d.icon, { name: 'icon.png', type: 'image/png', sha: sha(PNG_BYTES) });
    assert.deepEqual(d.attachments, [
      { name: 'note.txt', type: 'text/plain', sha: sha('note'), entry: { name: 'entry-name.txt', type: 'text/plain' } },
      { name: 'page.html', type: 'application/octet-stream', sha: sha('<b>x</b>'), entry: { name: 'p.html', type: 'text/html' } },
      { missing: true, name: 'gone.txt', type: 'text/plain' },
      { omitted: true, name: 'bad.txt', type: 'text/plain' },
      { missing: true, name: 'odd', type: 'x' },
      { missing: true, name: 'n', type: 't' },
    ]);
  });

  test('inline files by their decoded data URL, with the import\'s name and label rules; one that doesn\'t decode is unreadable', async () => {
    const d = await describeLocalFiles({
      iconDataURL: PNG,
      iconName: 'dot.png',
      attachments: [{ dataURL: textURL('x'), name: '', type: '' }, { dataURL: 'broken' }, { dataURL: 7 }],
    }, readRecord);
    assert.deepEqual(d.icon, { name: 'dot.png', type: 'image/png', sha: sha(PNG_BYTES) });
    assert.deepEqual(d.attachments[0], { name: 'file', type: 'text/plain', sha: sha('x'), entry: { name: '', type: '' } });
    assert.deepEqual(d.attachments.slice(1), [{ unreadable: true }, { unreadable: true }]);
  });

  test('a rejected read rejects; records are read once per id (the cache)', async () => {
    let reads = 0;
    const cache = new Map();
    const counting = async (id) => { reads++; return recs.get(id); };
    await describeLocalFiles({ iconId: 'f_icon00000001', attachments: [{ id: 'f_icon00000001', name: 'a' }] }, counting, cache);
    assert.equal(reads, 1);
    await assert.rejects(describeLocalFiles({ iconId: 'f_icon00000001' }, async () => { throw new Error('boom'); }));
    assert.deepEqual(await describeRecord(recs.get('f_att000000001')), { name: 'note.txt', type: 'text/plain', sha: sha('note') });
    assert.deepEqual(await describeRecord(recs.get('f_bad000000001')), { unreadable: true });
    assert.equal(await recordDescriptor('f_zzz', async () => undefined, new Map()), null);
  });

  test('preparedContent: files by their stored type and digest, kept references by the local record\'s descriptor, markers as markers', async () => {
    const p = await fileOf([{ id: 't_1', iconId: 'f_icon00000001', attachments: [{ id: 'f_att000000001', name: 'x' }, { name: 'u.txt', type: 'text/plain', dataURL: textURL('u') }, { name: 'm.txt', type: 'text/plain', omitted: true }] }], ['f_icon00000001', 'f_att000000001']);
    const records = new Map([['f_icon00000001', { name: 'icon.png', type: 'image/png', sha: 'hh' }]]);
    const c = preparedContent(p.items[0], records);
    assert.deepEqual(c.icon, { name: 'icon.png', type: 'image/png', sha: 'hh' });
    assert.deepEqual(c.attachments, [{ unreadable: true }, { name: 'u.txt', type: 'text/plain', sha: sha('u') }, { omitted: true, name: 'm.txt', type: 'text/plain' }]);
  });
});

// ---------- the tasks outcome ----------

/** The descriptors of every local object item and record, as the preview computes them. */
async function knownOf(local, recs) {
  const cache = new Map();
  const readRecord = async (id) => recs.get(id);
  const items = new Map();
  for (const item of local) if (isObj(item)) items.set(item, await describeLocalFiles(item, readRecord, cache));
  const records = new Map();
  for (const id of recs.keys()) records.set(id, await recordDescriptor(id, readRecord, cache));
  return { items, records };
}

async function merge(local, fileItems, { recs = new Map(), ids = makeIds(), exists } = {}) {
  const p = await fileOf(fileItems, exists || [...recs.keys()]);
  const known = await knownOf(local, recs);
  return { p, ids, ...mergeList(local, p.items, known, ids) };
}

describe('mergeList (item 11): every Merge case', () => {
  const A = { id: 't_a', title: 'A', completed: false, updatedAt: 100 };
  const B = { id: 't_b', title: 'B', completed: false, updatedAt: 100 };
  const C = { id: 't_c', title: 'C', completed: true, updatedAt: 100 };

  test('an id missing locally is inserted after the last active item (and a deleted task comes back)', async () => {
    const r = await merge([A, null, B, C, 7], [{ id: 't_n', title: 'N', completed: false }]);
    assert.deepEqual(r.list.map((i) => (isObj(i) ? i.id : i)), ['t_a', null, 't_b', 't_n', 't_c', 7]);
    assert.deepEqual(r.counts, { new: 1, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0, filesKept: 0, filesDropped: 0 });
    assert.deepEqual(r.inserted, [{ id: 't_n', json: JSON.stringify({ id: 't_n', title: 'N', completed: false, attachments: [] }) }]);
    assert.deepEqual(r.replaced, []);
  });

  test('a completed item is appended at the end, in file order; later inserts go after the one inserted before them', async () => {
    const r = await merge([A, B, C], [
      { id: 't_d1', title: 'd1', completed: true },
      { id: 't_n1', title: 'n1', completed: false },
      { id: 't_d2', title: 'd2', completed: true },
      { id: 't_n2', title: 'n2' },
    ]);
    assert.deepEqual(r.list.map((i) => i.id), ['t_a', 't_b', 't_n1', 't_n2', 't_c', 't_d1', 't_d2']);
  });

  test('with no active local item an active insert goes to index 0', async () => {
    const r = await merge([C], [{ id: 't_n', title: 'N', completed: false }]);
    assert.deepEqual(r.list.map((i) => i.id), ['t_n', 't_c']);
    const empty = await merge([], [{ id: 't_n', title: 'N' }]);
    assert.deepEqual(empty.list.map((i) => i.id), ['t_n']);
  });

  test('imported newer replaces the local item in place; the replaced pair carries the JSON of both', async () => {
    const r = await merge([A, B], [{ id: 't_a', title: 'A2', completed: false, updatedAt: 200 }]);
    assert.equal(r.list.length, 2);
    assert.equal(r.list[0].title, 'A2');
    assert.equal(r.list[1], B);
    assert.equal(r.counts.updated, 1);
    assert.deepEqual(r.replaced, [{ id: 't_a', before: JSON.stringify(A), after: JSON.stringify(r.list[0]) }]);
    assert.equal(r.list[0].updatedAt, 200);
  });

  test('local newer is kept; nothing is written', async () => {
    const r = await merge([A], [{ id: 't_a', title: 'A2', completed: false, updatedAt: 50 }]);
    assert.equal(r.counts.keptNewer, 1);
    assert.deepEqual(r.list, [A]);
    assert.equal(r.list[0], A);
  });

  test('equal stamps: a conflict copy with importedFrom and the suffix, placed like an insert', async () => {
    const r = await merge([A, C], [{ id: 't_a', title: 'A2', completed: false, updatedAt: 100 }]);
    assert.equal(r.counts.conflicts, 1);
    assert.deepEqual(r.list.map((i) => i.id), ['t_a', 't_000000000001', 't_c']);
    assert.deepEqual(r.list[1], { id: 't_000000000001', title: 'A2 (imported)', completed: false, updatedAt: 100, importedFrom: 't_a', attachments: [] });
    assert.deepEqual(Object.keys(r.list[1]), ['id', 'title', 'completed', 'updatedAt', 'attachments', 'importedFrom'], 'importedFrom appended, title in place');
    assert.equal(r.list[0], A, 'the local item stays');
  });

  test('a conflict copy of a completed item goes to the end; importedFrom replaces one the file carried; a missing title gets the suffix alone', async () => {
    const r = await merge([A, C], [{ id: 't_a', completed: true, updatedAt: 100, importedFrom: 't_older', title: 'T' }, { id: 't_c', updatedAt: 100, completed: true }]);
    assert.deepEqual(r.list.map((i) => i.id), ['t_a', 't_c', 't_000000000001', 't_000000000002']);
    assert.equal(r.list[2].importedFrom, 't_a');
    assert.equal(r.list[3].title, ' (imported)');
    assert.deepEqual(Object.keys(r.list[3]), ['id', 'updatedAt', 'completed', 'attachments', 'importedFrom', 'title']);
  });

  test('both sides without updatedAt, one side without it, or a non-number: a copy', async () => {
    const X = { id: 't_x', title: 'X', completed: false };
    for (const [local, file] of [
      [X, { id: 't_x', title: 'X2' }],
      [X, { id: 't_x', title: 'X2', updatedAt: 5 }],
      [{ ...X, updatedAt: 5 }, { id: 't_x', title: 'X2' }],
      [{ ...X, updatedAt: '5' }, { id: 't_x', title: 'X2', updatedAt: 9 }],
      [{ ...X, updatedAt: 5 }, { id: 't_x', title: 'X2', updatedAt: null }],
      [{ ...X, updatedAt: Infinity }, { id: 't_x', title: 'X2', updatedAt: 9 }],
    ]) {
      const r = await merge([local], [file]);
      assert.equal(r.counts.conflicts, 1, JSON.stringify([local, file]));
      assert.equal(r.list.length, 2);
    }
  });

  test('identical content with another updatedAt is unchanged, whichever is newer; an unknown field makes content differ', async () => {
    const r = await merge([A], [{ id: 't_a', title: 'A', completed: false, updatedAt: 999 }]);
    assert.deepEqual(r.counts.unchanged, 1);
    assert.deepEqual(r.list, [A]);
    const old = await merge([A], [{ id: 't_a', title: 'A', completed: false, updatedAt: 1 }]);
    assert.equal(old.counts.unchanged, 1);
    const differs = await merge([A], [{ id: 't_a', title: 'A', completed: false, updatedAt: 999, futureField: 1 }]);
    assert.equal(differs.counts.updated, 1);
  });

  test('a local inline item is skipped, or unchanged when identical; the item stays byte for byte', async () => {
    const inline = { id: 't_i', title: 'I', completed: false, updatedAt: 1, attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('a') }] };
    const same = await merge([inline], [{ id: 't_i', title: 'I', completed: false, updatedAt: 500, attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('a') }] }]);
    assert.equal(same.counts.unchanged, 1);
    const other = await merge([inline], [{ id: 't_i', title: 'I2', completed: false, updatedAt: 500 }]);
    assert.deepEqual(other.counts.skippedInline, 1);
    assert.equal(other.list[0], inline);
    assert.equal(other.needs.length, 0);
    const inlineIcon = { id: 't_j', title: 'J', iconDataURL: PNG };
    const j = await merge([inlineIcon], [{ id: 't_j', title: 'J2', updatedAt: 9 }]);
    assert.equal(j.counts.skippedInline, 1);
  });

  test('the same file merged twice: the second outcome writes nothing', async () => {
    const recs = new Map();
    const file = [
      { id: 't_a', title: 'A2', completed: false, updatedAt: 200 },
      { id: 't_new', title: 'new', completed: false, iconDataURL: PNG, iconName: 'dot.png', attachments: [{ name: 'n.txt', type: 'text/plain', dataURL: textURL('n') }] },
      { id: 't_b', title: 'B2', completed: false, updatedAt: 100 },
      { title: 'no id', completed: false },
    ];
    const first = await merge([A, B], file, { recs });
    for (const P of first.needs) for (const f of P.files) recs.set(first.ids.fileId(f), { name: f.name, type: f.type, blob: f.blob });
    assert.equal(first.counts.new, 2);
    assert.equal(first.counts.updated, 1);
    assert.equal(first.counts.conflicts, 1);
    const second = await merge(first.list, file, { recs });
    assert.deepEqual(second.counts, { new: 0, updated: 0, conflicts: 0, unchanged: 4, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0, filesKept: 0, filesDropped: 0 });
    assert.deepEqual(second.list, first.list);
    assert.deepEqual(second.inserted, []);
    assert.deepEqual(second.replaced, []);
    assert.deepEqual(second.needs, []);
  });

  test('a conflict whose copy already exists is unchanged', async () => {
    const file = [{ id: 't_a', title: 'A2', completed: false, updatedAt: 100 }];
    const first = await merge([A], file);
    const second = await merge(first.list, file);
    assert.equal(second.counts.conflicts, 0);
    assert.equal(second.counts.unchanged, 1);
    assert.equal(second.list.length, 2);
  });

  test('non-object and id-less local entries stay in place and are never matched', async () => {
    const noId = { title: 'A', completed: false };
    const local = [null, 'x', noId, A, 5];
    const r = await merge(local, [{ id: 't_a', title: 'A', completed: false, updatedAt: 100 }, { id: 't_z', title: 'Z', completed: false }]);
    assert.equal(r.list[0], null);
    assert.equal(r.list[1], 'x');
    assert.equal(r.list[2], noId);
    assert.equal(r.list[3], A);
    assert.equal(r.list[r.list.length - 1], 5);
  });

  test('a fresh-id item is inserted once and, merged again with a new fresh id, is unchanged (no second copy)', async () => {
    const file = [{ title: 'no id', completed: false, color: '#6d28d9' }];
    const first = await merge([A], file);
    assert.equal(first.counts.new, 1);
    assert.equal(isFreshId(first.p.items[0]), true);
    assert.equal(first.list.length, 2);
    const second = await merge(first.list, file);
    assert.equal(second.counts.unchanged, 1);
    assert.equal(second.counts.new, 0);
    assert.equal(second.list.length, 2);
  });

  describe('markers on a winner keep the local files', () => {
    const recs = () => new Map([
      ['f_icon00000001', { name: 'icon.png', type: 'image/png', blob: new Blob([PNG_BYTES], { type: 'image/png' }) }],
      ['f_att000000001', { name: 'a.txt', type: 'text/plain', blob: new Blob(['aaa'], { type: 'text/plain' }) }],
    ]);
    const X = {
      id: 't_m', title: 'M', completed: false, updatedAt: 100, iconId: 'f_icon00000001',
      attachments: [{ id: 'f_att000000001', name: 'a.txt', type: 'text/plain' }],
    };

    test('an iconOmitted and an attachment marker with the same name and type take X\'s references (filesKept 2)', async () => {
      const r = await merge([X], [{ id: 't_m', title: 'M2', updatedAt: 200, iconOmitted: true, attachments: [{ name: 'a.txt', type: 'text/plain', omitted: true }] }], { recs: recs() });
      assert.equal(r.counts.updated, 1);
      assert.equal(r.counts.filesKept, 2);
      assert.equal(r.counts.filesDropped, 0);
      assert.equal(r.list[0].iconId, 'f_icon00000001');
      assert.deepEqual(r.list[0].attachments, [{ id: 'f_att000000001', name: 'a.txt', type: 'text/plain' }]);
      assert.equal(Object.hasOwn(r.list[0], 'iconOmitted'), false);
      assert.equal(r.ids.map.size, 0, 'no file of the import is used');
    });

    test('a marker with another name is dropped (filesDropped 1)', async () => {
      const r = await merge([X], [{ id: 't_m', title: 'M2', updatedAt: 200, iconOmitted: true, attachments: [{ name: 'other.txt', type: 'text/plain', omitted: true }] }], { recs: recs() });
      assert.equal(r.counts.filesKept, 1);
      assert.equal(r.counts.filesDropped, 1);
      assert.deepEqual(r.list[0].attachments, []);
      assert.equal(r.list[0].iconId, 'f_icon00000001');
    });

    test('markers keep the files on a conflict copy too; a marker is placed where the marker stood among the other entries', async () => {
      const r = await merge([X], [{
        id: 't_m', title: 'M2', updatedAt: 100, iconOmitted: true,
        attachments: [{ name: 'a.txt', type: 'text/plain', omitted: true }, { name: 'new.txt', type: 'text/plain', dataURL: textURL('new') }],
      }], { recs: recs() });
      assert.equal(r.counts.conflicts, 1);
      assert.equal(r.counts.filesKept, 2, 'the icon marker and the attachment marker');
      assert.equal(r.counts.filesDropped, 0);
      const copy = r.list[1];
      assert.equal(copy.iconId, 'f_icon00000001');
      assert.deepEqual(copy.attachments.map((a) => a.name), ['a.txt', 'new.txt']);
      assert.equal(copy.attachments[0].id, 'f_att000000001');
      assert.equal(copy.importedFrom, 't_m');
    });

    // (fix loop 1, FX5-2) Mutation: `keptMarkers` pairing marker place i with local place i (the raw index).
    test('a dangling local entry before the marker does not shift it; a marker repeated beside equal files pairs in order', async () => {
      const lrecs = new Map([['f_att000000001', { name: 'a.txt', type: 'text/plain', blob: new Blob(['aaa'], { type: 'text/plain' }) }]]);
      const L = {
        id: 't_p', title: 'P', completed: false, updatedAt: 100,
        attachments: [{ id: 'f_dang00000001', name: 'gone.txt', type: 'text/plain' }, { id: 'f_att000000001', name: 'a.txt', type: 'text/plain' }],
      };
      const r = await merge([L], [{ id: 't_p', title: 'P2', updatedAt: 200, attachments: [{ name: 'a.txt', type: 'text/plain', omitted: true }] }], { recs: lrecs });
      assert.equal(r.counts.updated, 1);
      assert.equal(r.counts.filesKept, 1);
      assert.equal(r.counts.filesDropped, 0);
      assert.deepEqual(r.list[0].attachments, [{ id: 'f_att000000001', name: 'a.txt', type: 'text/plain' }]);
      // two markers of one name over two local entries of that name: the first takes the first, the second the second
      const L2 = {
        id: 't_q', title: 'Q', completed: false, updatedAt: 100,
        attachments: [{ id: 'f_att000000001', name: 'a.txt', type: 'text/plain' }, { id: 'f_att000000002', name: 'a.txt', type: 'text/plain' }],
      };
      const lrecs2 = new Map([...lrecs, ['f_att000000002', { name: 'a.txt', type: 'text/plain', blob: new Blob(['bbb'], { type: 'text/plain' }) }]]);
      const m = { name: 'a.txt', type: 'text/plain', omitted: true };
      const r2 = await merge([L2], [{ id: 't_q', title: 'Q2', updatedAt: 200, attachments: [m, { ...m }] }], { recs: lrecs2 });
      assert.deepEqual(r2.list[0].attachments.map((a) => a.id), ['f_att000000001', 'f_att000000002']);
      assert.equal(r2.counts.filesKept, 2);
    });

    // (fix loop 1, FX5-3) Mutation: `printable(X)` in the replace branch back to a bare `JSON.stringify`.
    test('a local item nested too deep to print is never replaced: kept in place, counted skippedUnprintable; no throw', async () => {
      let deep = [];
      for (let i = 0; i < 100000; i++) deep = [deep];
      const X = { id: 't_deep', title: 'old', completed: false, updatedAt: 10, deep };
      const r = await merge([X], [{ id: 't_deep', title: 'new', completed: false, updatedAt: 50 }]);
      assert.equal(r.list[0], X, 'the same object, in place');
      assert.equal(r.counts.skippedUnprintable, 1);
      assert.equal(r.counts.updated, 0);
      assert.deepEqual(r.replaced, []);
      // an equal stamp makes a conflict copy of the file item, whose own data prints: no throw there either
      const eq = await merge([X], [{ id: 't_deep', title: 'new', completed: false, updatedAt: 10 }]);
      assert.equal(eq.counts.conflicts, 1);
      assert.equal(eq.list[0], X);
    });

    // (fix loop 1, FX5-4) Mutation: the literal type compare in `markerMatches`.
    test('a marker of a label and an entry of the stored type of the same bytes name one file, both ways; another name or other bytes do not', async () => {
      const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' });
      const lrecs = new Map([['f_svg000000001', { name: 'logo.svg', type: 'application/octet-stream', blob: svg }]]);
      const L = { id: 't_s', title: 'S', completed: false, updatedAt: 100, attachments: [{ id: 'f_svg000000001', name: 'logo.svg', type: 'application/octet-stream' }] };
      const win = (name, type) => merge([L], [{ id: 't_s', title: 'S2', updatedAt: 200, attachments: [{ name, type, omitted: true }] }], { recs: lrecs });
      const same = await win('logo.svg', 'image/svg+xml');
      assert.equal(same.counts.filesKept, 1);
      assert.deepEqual(same.list[0].attachments, [{ id: 'f_svg000000001', name: 'logo.svg', type: 'application/octet-stream' }]);
      assert.equal((await win('logo.svg', 'application/octet-stream')).counts.filesKept, 1, 'the literal types are equal');
      assert.equal((await win('other.svg', 'image/svg+xml')).counts.filesDropped, 1, 'another name');
      assert.equal((await win('logo.svg', 'text/plain')).counts.filesDropped, 1, 'a label that names another stored type under these bytes');
      // the other direction: the entry keeps classic's label, the marker has the stored type
      const L2 = { ...L, attachments: [{ id: 'f_svg000000001', name: 'logo.svg', type: 'image/svg+xml' }] };
      const back = await merge([L2], [{ id: 't_s', title: 'S2', updatedAt: 200, attachments: [{ name: 'logo.svg', type: 'application/octet-stream', omitted: true }] }], { recs: lrecs });
      assert.equal(back.counts.filesKept, 1);
      // and the plain comparison (identical content) agrees: the same file again with no newer side makes no copy
      const twice = await merge([L], [{ id: 't_s', title: 'S', completed: false, updatedAt: 100, attachments: [{ name: 'logo.svg', type: 'image/svg+xml', omitted: true }] }], { recs: lrecs });
      assert.equal(twice.counts.unchanged, 1);
    });

    test('an unmatched marker with nothing local is dropped on an insert as item 9 drops it', async () => {
      const r = await merge([], [{ id: 't_k', title: 'K', iconOmitted: true, attachments: [{ name: 'a.txt', type: 'text/plain', omitted: true }] }]);
      assert.equal(Object.hasOwn(r.list[0], 'iconId'), false);
      assert.deepEqual(r.list[0].attachments, []);
      assert.equal(r.counts.filesKept + r.counts.filesDropped, 0, 'only updated items and copies count marker slots');
    });
  });

  test('every local entry the outcome does not replace or remove is the same object (an inline item, a non-object, an id-less item included)', async () => {
    const inline = { id: 't_i', title: 'I', attachments: [{ name: 'a', dataURL: textURL('a') }] };
    const noId = { title: 'no id' };
    const local = [A, inline, null, noId, B, C];
    const r = await merge(local, [{ id: 't_a', title: 'A2', updatedAt: 500 }, { id: 't_n', title: 'N' }]);
    for (const entry of local) if (entry !== A) assert.ok(r.list.includes(entry), `kept: ${JSON.stringify(entry)}`);
    assert.equal(r.list.includes(A), false);
    assert.equal(r.list.length, local.length + 1);
  });

  test('the preview placeholders are distinct: two new files give f_000000000001 and f_000000000002', async () => {
    const r = await merge([], [
      { id: 't_1', title: '1', iconDataURL: PNG },
      { id: 't_2', title: '2', attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('a') }] },
    ]);
    assert.equal(r.list[0].iconId, 'f_000000000001');
    assert.equal(r.list[1].attachments[0].id, 'f_000000000002');
    assert.deepEqual(r.needs.map((P) => P.id), ['t_1', 't_2']);
  });

  test('a local item with no descriptors in known is different content', async () => {
    const p = await fileOf([{ id: 't_a', title: 'A', completed: false, updatedAt: 100 }]);
    const r = mergeList([A], p.items, { items: new Map(), records: new Map() }, makeIds());
    assert.equal(r.counts.conflicts, 1, 'identical content could not be shown, so the item is a conflict');
  });

  test('argument mistakes are TypeErrors', () => {
    assert.throws(() => mergeList('x', [], { items: new Map(), records: new Map() }, makeIds()), { name: 'TypeError', message: /mergeList/ });
    assert.throws(() => mergeList([], [], {}, makeIds()), { name: 'TypeError', message: /mergeList/ });
    assert.throws(() => mergeList([], [], { items: new Map(), records: new Map() }, {}), { name: 'TypeError', message: /mergeList/ });
  });
});

// (fix loop 2, FX5-16) One budget of table cells for a whole decision (`ALIGN_BUDGET_CELLS`), shared by every attachment comparison a
// `mergeList` makes. Past it a comparison counts as different content and a marker keeps the local entry of its own place when its name and
// stored type match. Mutation: the budget not spent (`spendCells` always true).
describe('one cell budget for a whole Merge decision (FX5-16)', () => {
  const N = 990; // 991 x 991 cells a table: ALIGN_BUDGET_CELLS holds four of them
  const dangling = (i) => ({ id: `f_gone${String(i).padStart(5, '0')}`, name: `s${i}.png`, type: 'image/png' });
  const L = { id: 't_big', title: 'Big', completed: false, updatedAt: 100, attachments: Array.from({ length: N }, (_, i) => dangling(i)) };
  const markers = (name) => Array.from({ length: N }, (_, i) => ({ name: name(i), type: 'image/png', omitted: true }));

  test('the first four comparisons of a decision align; the rest count as different content (a new item, never a silent merge)', async () => {
    assert.equal(ALIGN_BUDGET_CELLS, 4_000_000);
    const items = Array.from({ length: 6 }, () => ({ title: 'Big', completed: false, attachments: markers((i) => `other${i}.png`) }));
    resetWork();
    const r = await merge([L], items);
    assert.equal(r.counts.unchanged, 4, 'a marker that names no local entry stands for nothing: the lists align');
    assert.equal(r.counts.new, 2, 'past the budget the content is different: inserted, not merged away');
    assert.equal(r.list.length, 3);
    // The work is counted, not timed (fix loop 1, FX0-2): six comparisons, a budget of four tables of 991 x 991 cells.
    assert.equal(WORK.alignTables, 4, 'two comparisons were refused, not computed');
    assert.ok(WORK.alignCells <= ALIGN_BUDGET_CELLS, `${WORK.alignCells} cells computed, over one budget of ${ALIGN_BUDGET_CELLS}`);
  });

  test('past the budget a marker keeps the local entry of its own place when name and type match, and no other', async () => {
    const spend = Array.from({ length: 4 }, () => ({ title: 'Big', completed: false, attachments: markers((i) => `other${i}.png`) }));
    // place 2 names the local entry of place 5: kept by an alignment, not by its own place
    const names = (i) => (i === 2 ? 's5.png' : i < 10 ? `s${i}.png` : `x${i}.png`);
    const win = { id: 't_big', title: 'Big2', completed: false, updatedAt: 200, attachments: markers(names) };
    const r = await merge([L], [...spend, win]);
    assert.equal(r.counts.unchanged, 4);
    assert.equal(r.counts.updated, 1);
    assert.equal(r.counts.filesKept, 9, 'places 0 to 9 but 2');
    assert.equal(r.counts.filesDropped, N - 9);
    const stored = r.list.find((x) => x.id === 't_big');
    assert.deepEqual(stored.attachments.map((a) => a.id), Array.from({ length: 10 }, (_, i) => dangling(i).id).filter((_, i) => i !== 2));
  });

  test('sameContent with a spent budget is false for lists that align, and true again without one', () => {
    const a = { plain: 'P', icon: null, attachments: [{ omitted: true, name: 'a.txt', type: 'text/plain' }] };
    const b = { plain: 'P', icon: null, attachments: [{ missing: true, name: 'a.txt', type: 'text/plain' }] };
    assert.equal(sameContent(a, b), true);
    assert.equal(sameContent(a, b, { left: 3 }), false, 'the table needs 4 cells');
    assert.equal(sameContent(a, b, { left: 4 }), true);
  });
});

describe('replaceList (item 11)', () => {
  test('the file\'s items in order, local inline items kept at the end, a file item with a kept id left out; null local', async () => {
    const inline = { id: 't_i', title: 'kept', iconDataURL: PNG };
    const inline2 = { id: 't_j', title: 'kept too', attachments: [{ name: 'a', dataURL: textURL('a') }] };
    const plainLocal = { id: 't_p', title: 'dropped' };
    const p = await fileOf([{ id: 't_1', title: '1' }, { id: 't_i', title: 'file version of the inline item' }, { id: 't_2', title: '2' }]);
    const ids = makeIds();
    const r = replaceList([plainLocal, inline, null, inline2], p.items, ids);
    assert.deepEqual(r.list.map((i) => i.id), ['t_1', 't_2', 't_i', 't_j']);
    assert.equal(r.list[2], inline);
    assert.equal(r.list[3], inline2);
    assert.deepEqual([r.keptInline, r.skippedInline], [2, 1]);
    assert.deepEqual(r.counts, { written: 2, keptInline: 2, skippedInline: 1 });
    const none = replaceList(null, p.items, makeIds());
    assert.deepEqual(none.list.map((i) => i.id), ['t_1', 't_i', 't_2']);
    assert.deepEqual([none.keptInline, none.skippedInline], [0, 0]);
  });

  test('markers are dropped on replace (nothing local to keep)', async () => {
    const p = await prep(JSON.parse(fixtureText('v1-export-markers.json')));
    const r = replaceList([{ id: 't_mk1', iconId: 'f_icon00000001', attachments: [{ id: 'f_x00000000001', name: 'left-out.txt', type: 'text/plain' }] }], p.items, makeIds());
    assert.equal(Object.hasOwn(r.list[0], 'iconId'), false);
    assert.equal(r.list[0].attachments.every((a) => a.name !== 'left-out.txt'), true);
  });
});

// ---------- the group outcomes ----------

describe('importThemes', () => {
  const theme = (id, bg, extra = {}) => ({ id, name: `T ${id}`, description: 'd', isPreset: false, vars: { '--bg': bg }, ...extra });
  let n = 0;
  const makeId = () => `custom_1_new${++n}`;

  test('an identical theme is skipped; the same id with other content is a copy with a new id and the suffix; a local non-object stays in place', () => {
    const local = [null, theme('custom_a', '#111111')];
    const r = importThemes(local, [theme('custom_a', '#111111'), theme('custom_a', '#222222')], { newThemeId: makeId });
    assert.deepEqual(r.counts, { added: 0, copies: 1, unchanged: 1 });
    assert.equal(r.value.length, 3);
    assert.equal(r.value[0], null);
    assert.equal(r.value[1], local[1]);
    assert.equal(r.value[2].id, 'custom_1_new1', 'a copy takes a new id, never the file\'s');
    assert.equal(r.value[2].name, 'T custom_a (imported)');
    assert.deepEqual(r.value[2].vars, { '--bg': '#222222' });
    assert.deepEqual(Object.keys(r.value[2]), ['id', 'name', 'description', 'isPreset', 'vars']);
  });

  test('a preset id is a copy; a new id is added unless a local theme equals it apart from its id; a copy that exists is unchanged', () => {
    const r = importThemes([theme('custom_a', '#111111')], [theme('midnight', '#333333'), theme('custom_b', '#444444'), theme('custom_c', '#111111', { name: 'T custom_a' })], { newThemeId: makeId });
    assert.deepEqual(r.counts, { added: 1, copies: 1, unchanged: 1 });
    assert.deepEqual(r.value.map((t) => t.id), ['custom_a', 'custom_1_new2', 'custom_b']);
    assert.equal(r.value[1].name, 'T midnight (imported)');
    const again = importThemes(r.value, [theme('midnight', '#333333'), theme('custom_b', '#444444')], { newThemeId: makeId });
    assert.equal(again.value, null, 'importing the same themes twice adds nothing');
    assert.deepEqual(again.counts, { added: 0, copies: 0, unchanged: 2 });
  });

  // (fix loop 1, FX5-5) Mutation: `trim() !== ''` removed from cleanImportedTheme's name rule.
  test('a theme with a blank name is stored as Imported theme, and its copy is named Imported theme (imported)', () => {
    const cleaned = cleanImportedTheme({ id: 'custom_a', name: '  ', vars: { '--bg': '#222222' } });
    assert.equal(cleaned.name, 'Imported theme');
    const r = importThemes([theme('custom_a', '#111111')], [cleaned], { newThemeId: makeId });
    assert.equal(r.value[1].name, 'Imported theme (imported)');
  });

  // (fix loop 1, FX5-8) The list is indexed once. `oldImportThemes` is the function as it was (a scan of the growing list per file theme), the
  // reference for the small case; the large one counts the keys it makes. Mutation: the scans back (`list.find` and `list.some` of 635634a).
  const oldImportThemes = (local, themes, makeId) => {
    const withoutId = (t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'id'));
    const cleanKey = (t) => { const c = cleanImportedTheme(t); return c === null ? null : canonicalJSON(c); };
    const apart = (t) => { const c = cleanImportedTheme(t); return c === null ? null : canonicalJSON(withoutId(c)); };
    const list = local.slice();
    const counts = { added: 0, copies: 0, unchanged: 0 };
    let changed = false;
    for (const T of themes) {
      const key = cleanKey(T);
      const same = list.find((t) => isObj(t) && t.id === T.id);
      let kind = 'added';
      if (same !== undefined) {
        if (cleanKey(same) === key) { counts.unchanged++; continue; }
        kind = 'copies';
      } else if (['midnight', 'soft-light'].includes(T.id)) kind = 'copies';
      const toAdd = kind === 'copies' ? { ...T, id: makeId(), name: `${typeof T.name === 'string' ? T.name : 'Imported theme'} (imported)` } : T;
      const a = apart(toAdd);
      if (list.some((t) => isObj(t) && apart(t) === a)) { counts.unchanged++; continue; }
      list.push(toAdd);
      counts[kind]++;
      changed = true;
    }
    return { value: changed ? list : null, counts };
  };

  test('the indexed import gives the old scan\'s result on a mixed list: duplicates in the file, a preset id, an id twice locally, non-objects', () => {
    const local = [null, theme('custom_a', '#111111'), 7, theme('custom_a', '#999999'), theme('custom_b', '#222222', { name: 'other' })];
    const file = [
      theme('custom_a', '#111111'), theme('custom_a', '#999999'), theme('custom_a', '#333333'), theme('custom_a', '#333333'),
      theme('midnight', '#444444'), theme('midnight', '#444444'), theme('custom_c', '#222222', { name: 'other' }), theme('custom_d', '#555555'),
      theme('custom_d', '#666666'), theme('soft-light', '#555555'),
    ].map((t) => cleanImportedTheme(t));
    let n1 = 0;
    let n2 = 0;
    const now = importThemes(local, file, { newThemeId: () => `custom_9_${++n1}` });
    const old = oldImportThemes(local, file, () => `custom_9_${++n2}`);
    assert.deepEqual(now, old);
    assert.equal(now.value.length > local.length, true);
  });

  test('5,000 file themes against 5,000 local ones make a linear number of theme keys, and the index follows every push (no scan of the list per theme)', () => {
    const mk = (prefix, i) => cleanImportedTheme({ id: `${prefix}${i}`, name: `n${prefix}${i}`, vars: { '--bg': `#${(i % 4096).toString(16).padStart(3, '0')}` }, extra: `${prefix}${i}` });
    const local = Array.from({ length: 5000 }, (_, i) => mk('l', i));
    const file = Array.from({ length: 5000 }, (_, i) => (i % 2 === 0 ? mk('f', i) : mk('l', i)));
    // Then the repeats that only an index kept up with every push can see: 1,000 file themes met again by id (the first of them was pushed), and
    // 500 with another id and the same content apart from it (the key was added to the index when its first was pushed).
    for (let i = 0; i < 1000; i++) file.push(mk('f', i * 2));
    for (let i = 0; i < 500; i++) {
      file.push(cleanImportedTheme({ id: `g${i}`, name: `nf${i * 2}`, vars: { '--bg': `#${((i * 2) % 4096).toString(16).padStart(3, '0')}` }, extra: `f${i * 2}` }));
    }
    resetWork();
    const r = importThemes(local, file);
    // Counted, not timed (fix loop 1, FX0-2): the indexed import makes about 1.5 keys a theme (18,000 here); a scan of the list per theme makes 25 million.
    assert.ok(WORK.themeKeys <= 2 * (local.length + file.length), `${WORK.themeKeys} theme keys made for ${local.length} local and ${file.length} file themes`);
    assert.equal(r.counts.added, 2500);
    assert.equal(r.counts.unchanged, 2500 + 1000 + 500, 'a repeat is unchanged only when the index holds what an earlier push added');
    assert.equal(r.value.length, 7500);
  });

  test('the default new id has classic\'s shape', () => {
    const r = importThemes([], [theme('midnight', '#333333')]);
    assert.match(r.value[0].id, /^custom_\d+_[a-z0-9]{6}$/);
  });
});

describe('importTiles, importDefaults', () => {
  const idsOf = (map) => ({ fileId: (f) => { if (!map.has(f)) map.set(f, 'f_' + String(map.size + 1).padStart(12, '0')); return map.get(f); }, taskId: () => 't_x' });
  const known = (records = {}) => ({ items: new Map(), records: new Map(Object.entries(records)) });
  const fileDesc = (name, type, hash) => Object.freeze({ slot: 'tile', blob: new Blob([hash]), name, type, sha: hash });

  test('colors union case-insensitively; icons union by sha and stored type; new icons put under distinct placeholders', () => {
    const local = { colors: ['#6d28d9'], icons: ['f_local0000001'], other: 1 };
    const a = fileDesc('icon', 'image/png', 'sha-a');
    const b = fileDesc('icon', 'image/png', 'sha-b');
    const same = fileDesc('icon', 'image/png', 'sha-local');
    const r = importTiles(local, { colors: ['#6D28D9', '#ef4444'], icons: [a, b, same], invalid: 0 }, known({ f_local0000001: { name: 'icon', type: 'image/png', sha: 'sha-local' } }), idsOf(new Map()));
    assert.deepEqual(r.value, { colors: ['#6d28d9', '#ef4444'], icons: ['f_local0000001', 'f_000000000001', 'f_000000000002'], other: 1 });
    assert.deepEqual(r.files, [a, b]);
    assert.deepEqual(r.counts, { colorsAdded: 1, iconsAdded: 2 });
    assert.deepEqual(r.kept, []);
  });

  test('a new icon reuses the record of a task file of this import with the same sha and stored type', () => {
    const map = new Map();
    const taskFile = fileDesc('shared.png', 'image/png', 'sha-t');
    const tile = fileDesc('icon', 'image/png', 'sha-t');
    const r = importTiles({}, { colors: [], icons: [tile], invalid: 0 }, known(), idsOf(map), [taskFile]);
    assert.deepEqual(r.files, []);
    assert.deepEqual(r.value, { icons: [map.get(taskFile)] });
    assert.equal(r.counts.iconsAdded, 1);
  });

  test('odd stored tiles: a field the schema refuses is left byte for byte and listed in kept; the other field is still patched; nothing throws', () => {
    const fresh = fileDesc('icon', 'image/png', 'sha-n');
    const incoming = { colors: ['#112233', '#445566'], icons: [fresh], invalid: 0 };
    for (const odd of [{ colors: 'red', icons: [] }, { colors: ['red', '#6d28d9', '#6d28d9'], icons: [] }, { colors: ['#11223344'], icons: [] }]) {
      const r = importTiles(odd, incoming, known(), idsOf(new Map()));
      assert.deepEqual(r.kept, ['colors'], JSON.stringify(odd));
      assert.deepEqual(r.value.colors, odd.colors, 'byte for byte');
      assert.deepEqual(r.value.icons, ['f_000000000001']);
      assert.deepEqual(r.files, [fresh]);
    }
    const bothOdd = importTiles({ colors: 'x', icons: 'y' }, incoming, known(), idsOf(new Map()));
    assert.equal(bothOdd.value, null);
    assert.deepEqual(bothOdd.kept, ['colors', 'icons']);
    assert.deepEqual(bothOdd.files, []);
    assert.equal(importTiles({ colors: ['#112233'], icons: [] }, { colors: ['#112233'], icons: [], invalid: 0 }, known(), idsOf(new Map())).value, null);
  });

  test('two new tile icons given distinct placeholders pass patchTiles; one placeholder for both would not', () => {
    const a = fileDesc('icon', 'image/png', 'sha-a');
    const b = fileDesc('icon', 'image/png', 'sha-b');
    const r = importTiles({}, { colors: [], icons: [a, b], invalid: 0 }, known(), idsOf(new Map()));
    assert.deepEqual(r.value.icons, ['f_000000000001', 'f_000000000002']);
    assert.throws(() => patchTiles({}, { icons: ['f_000000000001', 'f_000000000001'] }), { name: 'TypeError' }, 'the failure a shared placeholder would cause');
  });

  // (fix loop 2, FX5-17) The three scans of the tile icons are indexed once. `oldImportTiles` is the function as it was (`present.some`,
  // `writes.some` and `taskFiles.find` per file icon), the reference for the mixed small case; the large case has a time budget.
  // Mutation: the index not updated (`writeKeys` never added to).
  const oldImportTiles = (localTiles, tiles, kn, ids, taskFiles = []) => {
    const view = tilesView(localTiles);
    const files = [];
    const patch = {};
    const kept = [];
    const counts = { colorsAdded: 0, iconsAdded: 0 };
    const have = new Set(view.colors.map((c) => c.toLowerCase()));
    const addedColors = [];
    for (const c of tiles.colors) if (!have.has(c.toLowerCase())) { have.add(c.toLowerCase()); addedColors.push(c); }
    if (addedColors.length > 0) {
      if (!view.unknown.includes('colors')) { patch.colors = [...view.colors, ...addedColors]; counts.colorsAdded = addedColors.length; } else kept.push('colors');
    }
    const addedIcons = [];
    const present = view.icons.map((id) => kn.records.get(id)).filter((d) => d && !d.unreadable);
    const writes = [];
    for (const file of tiles.icons) {
      if (present.some((d) => d.sha === file.sha && d.type === file.type)) continue;
      if (writes.some((f) => f.sha === file.sha && f.type === file.type)) continue;
      const reuse = taskFiles.find((f) => f.sha === file.sha && f.type === file.type);
      writes.push(reuse || file);
      addedIcons.push({ file, reuse });
    }
    if (addedIcons.length > 0) {
      if (!view.unknown.includes('icons')) {
        const next = [...view.icons];
        for (const { file, reuse } of addedIcons) {
          next.push(ids.fileId(reuse || file));
          if (!reuse) files.push(file);
        }
        patch.icons = next;
        counts.iconsAdded = addedIcons.length;
      } else kept.push('icons');
    }
    const value = Object.keys(patch).length > 0 ? patchTiles(localTiles, patch) : null;
    return { value, files: value === null ? [] : files, counts, kept };
  };

  test('the indexed scans give the old function\'s output on a mixed case: local duplicates, repeats in the file, task files (the first wins), an unreadable record', () => {
    const f = (n, type = 'image/png') => fileDesc(`i${n}`, type, `sha-${n}`);
    const local = { colors: ['#6d28d9'], icons: ['f_loc000000001', 'f_loc000000002', 'f_loc000000003', 'f_loc000000004'] };
    const kn = known({
      f_loc000000001: { name: 'icon', type: 'image/png', sha: 'sha-1' },
      f_loc000000002: { name: 'icon', type: 'image/gif', sha: 'sha-2' },
      f_loc000000003: { unreadable: true },
    });
    const a = f(1); const b = f(2); const b2 = f(2, 'image/gif'); const c = f(3); const c2 = f(3); const d = f(4);
    const icons = [a, b, b2, c, c2, d, f(4), f(5), f(5, 'image/gif')];
    const taskFiles = [fileDesc('t', 'image/png', 'sha-4'), fileDesc('t2', 'image/png', 'sha-4'), fileDesc('u', 'image/gif', 'sha-5')];
    const tiles = { colors: ['#112233'], icons, invalid: 0 };
    const was = oldImportTiles(local, tiles, kn, idsOf(new Map()), taskFiles);
    const now = importTiles(local, tiles, kn, idsOf(new Map()), taskFiles);
    assert.deepEqual(now, was);
    assert.deepEqual(now.counts, { colorsAdded: 1, iconsAdded: 5 }, 'b (png: sha-2 is local as gif only), c (unreadable record), d, 5, 5 gif');
    assert.ok(now.files.includes(b) && !now.files.includes(b2), 'the png b is new; the gif b2 is the local one');
  });

  test('20,000 distinct tile icons, as many local ones and as many task files: a linear number of file keys, and the counts are the exact ones', () => {
    const N = 20000;
    const mk = (i) => fileDesc(`i${i}`, 'image/png', `sha-${i}`);
    const localIds = Array.from({ length: N }, (_, i) => `f_loc${String(i).padStart(8, '0')}`);
    const records = Object.fromEntries(localIds.map((id, i) => [id, { name: 'icon', type: 'image/png', sha: `sha-${i}` }]));
    // the file's icons: the first half are the local ones, the second half are new ones, twice each (repeats), half of those with a task file
    const icons = [];
    for (let i = 0; i < N / 2; i++) icons.push(mk(i));
    for (let i = N; i < N + N / 2; i++) { icons.push(mk(i)); icons.push(mk(i)); }
    const taskFiles = Array.from({ length: N }, (_, i) => mk(N + i));
    resetWork();
    const r = importTiles({ icons: localIds }, { colors: [], icons, invalid: 0 }, known(records), idsOf(new Map()), taskFiles);
    assert.equal(r.counts.iconsAdded, N / 2, 'the repeats and the local ones add nothing');
    assert.equal(r.files.length, 0, 'every new icon reuses a task file');
    assert.equal(r.value.icons.length, N + N / 2);
    // Counted, not timed (fix loop 1, FX0-2): the three indexes make a few file keys per icon, local icon and task file; a scan makes N times N.
    assert.ok(WORK.fileKeys <= 2 * (localIds.length + icons.length + taskFiles.length), `${WORK.fileKeys} file keys made`);
  });

  test('prepareImport keeps one file for the tile icons of one digest and type, however they repeat', async () => {
    const txt = (s, type = 'text/plain') => textURL(s, type);
    const p = await prepareImport({ version: 1, tasks: [], tiles: { colors: [], icons: [PNG, txt('a'), txt('a'), PNG, txt('b'), txt('a', 'text/markdown'), txt('b')] } }, { recordExists: new Set(), newTaskId: freshCounter() });
    // text/markdown is stored as application/octet-stream (not a safe type): the same bytes as the text/plain 'a' under another stored type
    assert.deepEqual(p.tiles.icons.map((x) => x.type), ['image/png', 'text/plain', 'text/plain', 'application/octet-stream']);
    assert.equal(p.tiles.icons.length, 4, 'png, a, b and the markdown a (another stored type); the repeats are dropped');
    assert.equal(new Set(p.tiles.icons.map((x) => `${x.sha}|${x.type}`)).size, 4);
  });

  test('importDefaults: a color when it differs (case-insensitively), an icon nothing when the local one has the same sha and type, else a reused record or a file to put; nulls leave the local alone', () => {
    const icon = fileDesc('icon', 'image/gif', 'sha-g');
    const settings = { defaultColor: '#6D28D9', defaultIconId: 'f_cur000000001' };
    const none = importDefaults(settings, { color: '#6d28d9', icon }, known({ f_cur000000001: { name: 'icon', type: 'image/gif', sha: 'sha-g' } }), idsOf(new Map()));
    assert.equal(none.value, null);
    assert.deepEqual(none.changes, []);
    const map = new Map();
    const both = importDefaults(settings, { color: '#10b981', icon }, known({ f_cur000000001: { name: 'icon', type: 'image/png', sha: 'other' } }), idsOf(map));
    assert.deepEqual(both.changes, ['defaultColor', 'defaultIconId']);
    assert.equal(both.value.defaultColor, '#10b981');
    assert.equal(both.value.defaultIconId, 'f_000000000001');
    assert.deepEqual(both.files, [icon]);
    const reuse = fileDesc('x', 'image/gif', 'sha-g');
    const reused = importDefaults({}, { color: null, icon }, known(), idsOf(map), [reuse]);
    assert.deepEqual(reused.files, []);
    assert.equal(reused.value.defaultIconId, map.get(reuse));
    assert.equal(importDefaults(settings, { color: null, icon: null }, known(), idsOf(new Map())).value, null);
  });
});

describe('importSettings, userParticleMax', () => {
  const local = { view: 'calendar', particles: { on: true, count: 3000, max: 9000 }, includeAttachments: false };

  test('known fields are clamped or listed; a particle max above the user\'s is ignored; the count is clamped to the resulting max; unknown fields are never taken', () => {
    const r = importSettings(local, {
      view: 'list', sort: 'title', particles: { count: 2000000, max: 50000 }, toolbarSearch: 'yes', futureSetting: 'x', includeTitles: true, reminders: { enabled: true },
    }, 9000);
    assert.deepEqual(r.changes, [
      { field: 'view', value: 'list' },
      { field: 'particles.count', value: 9000 },
      { field: 'sort', value: 'title' },
    ]);
    assert.deepEqual(r.ignored, ['particles.max']);
    assert.deepEqual(r.invalid, ['toolbarSearch']);
    assert.deepEqual(r.value, { view: 'list', particles: { on: true, count: 9000, max: 9000 }, includeAttachments: false, sort: 'title' });
    assert.equal(Object.hasOwn(r.value, 'futureSetting'), false);
    assert.equal(Object.hasOwn(r.value, 'includeTitles'), false);
    assert.equal(Object.hasOwn(r.value, 'reminders'), false);
  });

  test('a max within the user\'s is taken and the count is clamped to it; values equal to the stored ones are no change', () => {
    const r = importSettings(local, { particles: { max: 4000, count: 5000 }, view: 'calendar', showCreated: false }, 9000);
    assert.deepEqual(r.changes, [{ field: 'particles.count', value: 4000 }, { field: 'particles.max', value: 4000 }]);
    assert.deepEqual(r.value.particles, { on: true, count: 4000, max: 4000 });
    const same = importSettings(local, { view: 'calendar', particles: { on: true, count: 3000, max: 9000 } }, 9000);
    assert.equal(same.value, null);
    assert.deepEqual(same.changes, []);
    assert.deepEqual(same.ignored, []);
  });

  test('defaultColor and defaultIconId belong to the tiles box and are never taken here', () => {
    const r = importSettings({}, { defaultColor: '#10b981', defaultIconId: 'f_x00000000001', particles: 'x' }, 10000);
    assert.equal(r.value, null);
    assert.deepEqual(r.invalid, []);
  });

  test('userParticleMax: a stored max wins; else classic\'s keys seed it (hw.particlesMax 2000 -> 2000, a file max of 8000 is ignored; 50000 takes 30000)', () => {
    assert.equal(userParticleMax({ particles: { max: 9000 } }, { particlesMax: '2000' }), 9000);
    assert.equal(userParticleMax({}, { particlesMax: '2000' }), 2000);
    assert.equal(userParticleMax({}, {}), 10000);
    assert.equal(userParticleMax({ particles: 'x' }, { particlesMax: '50000' }), 50000);
    assert.equal(userParticleMax({ particles: { max: 5000000 } }, {}), 1000000);
    // v1.3.4 (item 2): the Max that Settings shows. A stored count with no stored max no longer takes classic's count for the default
    // (before: 20,000; now: the shown default max(10,000, the stored count) = 10,000).
    assert.equal(userParticleMax({ particles: { count: 3000 } }, { particlesCount: '20000' }), 10000);
    assert.equal(userParticleMax({ particles: { count: 30000 } }, {}), 30000);
    assert.equal(userParticleMax({ particles: { max: 'x' } }, { particlesMax: '2000' }), 2000);
    const small = importSettings({}, { particles: { max: 8000, count: 5000 } }, userParticleMax({}, { particlesMax: '2000' }));
    assert.deepEqual(small.ignored, ['particles.max']);
    assert.deepEqual(small.changes, [{ field: 'particles.count', value: 2000 }]);
    const big = importSettings({}, { particles: { max: 30000 } }, userParticleMax({}, { particlesMax: '50000' }));
    assert.deepEqual(big.changes, [{ field: 'particles.max', value: 30000 }]);
  });

  // v1.3.8, D4-2 (v1.3.4's Deferred): the particle leaves are compared with what the page shows (`particlesOf`: classic's keys seed what
  // mp.settings doesn't store), and a changed particle leaf writes the whole snapshot, as particlesPatch does. Mutation: `settingsView` back
  // in the comparison (the first two cases then list a change).
  describe('D4-2: the particle comparison uses what the page shows (v1.3.8)', () => {
    const classicOff = { particles: '0', particlesCount: '20000' }; // classic's off is '0' (js/triggers.js), its count 20,000: the page shows off, 20,000 of 20,000

    test('classic\'s keys off and 20,000, no stored particles, and a file holding off and 20,000: no change', () => {
      const userMax = userParticleMax({}, classicOff);
      assert.equal(userMax, 20000);
      const r = importSettings({}, { particles: { on: false, count: 20000 } }, userMax, classicOff);
      assert.deepEqual(r.changes, []);
      assert.equal(r.value, null);
      assert.equal(r.patch, null);
      // the same file read against the defaults (what the code did before) is a change in two fields
      const before = importSettings({}, { particles: { on: false, count: 20000 } }, userMax);
      assert.deepEqual(before.changes.map((c) => c.field), ['particles.on', 'particles.count']);
    });

    test('restoreSettings: a backup holding what the page shows is no change either, and one that differs writes the whole snapshot', () => {
      assert.equal(restoreSettings({}, { particles: { on: false, count: 20000, max: 20000 } }, classicOff).value, null);
      const r = restoreSettings({}, { particles: { on: true } }, classicOff);
      assert.deepEqual(r.changes, [{ field: 'particles.on', value: true }]);
      assert.deepEqual(r.patch, { particles: { on: true, count: 20000, max: 20000 } }, 'on, count and max: none of them was stored');
      assert.deepEqual(r.value.particles, { on: true, count: 20000, max: 20000 });
    });

    test('a changed leaf carries the snapshot of the fields that are not stored; a stored field equal to what is shown stays out; the other fields and unknown particle fields are kept', () => {
      const local = { view: 'calendar', particles: { on: true, count: 3000, max: 9000, future: 1 } };
      const r = importSettings(local, { particles: { count: 4000 } }, 9000, { particles: '0' });
      assert.deepEqual(r.changes, [{ field: 'particles.count', value: 4000 }]);
      assert.deepEqual(r.patch, { particles: { count: 4000 } }, 'on and max are stored and equal to what is shown');
      assert.deepEqual(r.value, { view: 'calendar', particles: { on: true, count: 4000, max: 9000, future: 1 } });
      const seeded = importSettings({ view: 'list', particles: { count: 3000 } }, { particles: { count: 4000 } }, 10000, { particles: '0' });
      assert.deepEqual(seeded.patch, { particles: { count: 4000, on: false, max: 10000 } }, 'on (classic: off) and max (default) were seeded, not stored: written with the change');
      assert.deepEqual(seeded.value, { view: 'list', particles: { count: 4000, on: false, max: 10000 } });
      const invalid = importSettings({ particles: { on: 'yes', count: 3000, max: 9000 } }, { particles: { count: 4000 } }, 9000);
      assert.deepEqual(invalid.patch, { particles: { count: 4000, on: true } }, 'a stored value of the wrong type is not stored: the shown one is written');
    });

    test('a stored field that differs from what is shown (clamped for display) is written with a change; the count follows a lowered max', () => {
      const r = importSettings({ particles: { on: true, count: 3000, max: 5000000 } }, { particles: { count: 4000 } }, 1000000);
      assert.deepEqual(r.patch, { particles: { count: 4000, max: 1000000 } }, 'the stored 5,000,000 is shown as 1,000,000, so the snapshot writes it');
      const lowered = importSettings({ particles: { on: true, count: 9000, max: 9000 } }, { particles: { max: 4000 } }, 9000);
      assert.deepEqual(lowered.changes, [{ field: 'particles.max', value: 4000 }]);
      assert.deepEqual(lowered.patch, { particles: { max: 4000, count: 4000 } });
    });

    test('classicRaws must be an object', () => {
      assert.throws(() => importSettings({}, {}, 1, null), (e) => e instanceof TypeError && /importSettings: classicRaws/.test(e.message));
      assert.throws(() => restoreSettings({}, {}, null), (e) => e instanceof TypeError && /restoreSettings: classicRaws/.test(e.message));
      assert.throws(() => restoreSettings({}, {}, 'x'), TypeError);
    });
  });

  test('combineSettingsPatches merges the tiles box and the settings box into one patch', () => {
    assert.equal(combineSettingsPatches(null, undefined), null);
    assert.deepEqual(combineSettingsPatches({ defaultColor: '#111111', particles: { count: 1 } }, null, { view: 'list', particles: { max: 5 } }), {
      defaultColor: '#111111', view: 'list', particles: { count: 1, max: 5 },
    });
  });
});

describe('the restore\'s four outcomes', () => {
  test('restoreThemes: by id the backup wins, local-only themes stay, a theme with no local id is appended, equal ones are unchanged; no cleaning', () => {
    const local = [{ id: 'a', name: 'A local' }, 5, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
    const r = restoreThemes(local, [{ id: 'a', name: 'A backup', vars: { '--bg': 'url(x)' } }, { id: 'b', name: 'B' }, { id: 'd', name: 'D' }, 'junk', { name: 'no id' }]);
    assert.deepEqual(r.counts, { replaced: 1, added: 1, unchanged: 1 });
    assert.deepEqual(r.value.map((t) => (isObj(t) ? t.id : t)), ['a', 5, 'b', 'c', 'd']);
    assert.equal(r.value[0].name, 'A backup');
    assert.deepEqual(r.value[0].vars, { '--bg': 'url(x)' }, 'the profile\'s own stored data is not cleaned');
    assert.equal(r.value[1], 5);
    assert.equal(restoreThemes([{ id: 'a' }], [{ id: 'a' }]).value, null);
  });

  test('restoreTiles: the backup\'s entries the local ones lack; the odd stored tiles give no throw, byte for byte, and kept', () => {
    const r = restoreTiles({ colors: ['#6d28d9'], icons: ['f_a00000000001'] }, { colors: ['#6D28D9', '#ef4444', 'red'], icons: ['f_a00000000001', 'f_b00000000001', 'bad'] });
    assert.deepEqual(r.value, { colors: ['#6d28d9', '#ef4444'], icons: ['f_a00000000001', 'f_b00000000001'] });
    assert.deepEqual(r.counts, { colorsAdded: 1, iconsAdded: 1 });
    for (const odd of [{ colors: 'red' }, { colors: ['red', '#6d28d9', '#6d28d9'] }, { colors: ['#11223344'] }]) {
      const q = restoreTiles(odd, { colors: ['#ef4444'], icons: ['f_b00000000001'] });
      assert.deepEqual(q.kept, ['colors'], JSON.stringify(odd));
      assert.deepEqual(q.value.colors, odd.colors);
      assert.deepEqual(q.value.icons, ['f_b00000000001']);
    }
    assert.equal(restoreTiles({}, {}).value, null);
  });

  test('restoreDefaults and restoreSettings: each valid field of the backup replaces the local one (null included); unknown fields and invalid values are not restored; no clamping or max rule', () => {
    const local = { defaultColor: '#6d28d9', defaultIconId: 'f_cur000000001', view: 'calendar', particles: { on: true, count: 3000, max: 9000 }, sort: 'dueAsc' };
    const backup = {
      defaultColor: null, defaultIconId: 'f_old000000001', view: 'list', futureSetting: 1, toolbarSearch: 'yes', sort: 'title',
      particles: { count: 800000, max: 1000000, on: 'x' },
    };
    const d = restoreDefaults(local, backup);
    assert.deepEqual(d.changes, ['defaultColor', 'defaultIconId']);
    assert.deepEqual([d.value.defaultColor, d.value.defaultIconId], [null, 'f_old000000001']);
    const s = restoreSettings(local, backup);
    assert.deepEqual(s.changes.map((c) => c.field), ['view', 'particles.count', 'particles.max', 'sort']);
    assert.deepEqual(s.value.particles, { on: true, count: 800000, max: 1000000 }, 'no max rule: the count above the user\'s old max is restored');
    assert.equal(s.value.view, 'list');
    assert.equal(Object.hasOwn(s.value, 'futureSetting'), false);
    assert.equal(Object.hasOwn(s.value, 'toolbarSearch'), false);
    assert.equal(restoreSettings(local, { view: 'calendar' }).value, null);
    assert.equal(restoreDefaults({}, { defaultColor: null }).value, null, 'null over the default null is no change');
  });
});

// ---------- the export ----------

describe('exportItems (item 13: the rules of classic\'s buildExportTasks)', () => {
  const pngRec = (name = 'icon.png') => ({ name, type: 'image/png', blob: new Blob([PNG_BYTES], { type: 'image/png' }) });
  const txtRec = (name = 'a.txt') => ({ name, type: 'text/plain', blob: new Blob(['aaa'], { type: 'text/plain' }) });
  const store = new Map([['f_icon00000001', pngRec()], ['f_att000000001', txtRec()]]);
  const read = async (id) => store.get(id);

  test('with files: a stored icon and attachments are inlined, iconId stays beside the data, a stored iconOmitted is deleted, a missing record changes nothing for an icon and is left out of the attachments', async () => {
    const items = [{
      id: 't_1', title: 'x', iconId: 'f_icon00000001', iconOmitted: true,
      attachments: [{ id: 'f_att000000001', name: 'entry.txt', type: 'x' }, { id: 'f_gone0000001', name: 'gone', type: 'x' }, { name: 'i.txt', type: 'text/plain', dataURL: textURL('i'), extra: 1 }, 'str', { name: 'neither' }],
    }, { id: 't_2', iconId: 'f_gone0000001' }, 'not an object', null];
    const { tasks, unreadable } = await exportItems(items, read);
    assert.deepEqual(unreadable, []);
    assert.equal(tasks.length, 2);
    assert.deepEqual(tasks[0], {
      id: 't_1', title: 'x', iconId: 'f_icon00000001',
      attachments: [{ name: 'a.txt', type: 'text/plain', dataURL: textURL('aaa') }, { name: 'i.txt', type: 'text/plain', dataURL: textURL('i'), extra: 1 }],
      iconDataURL: PNG, iconName: 'icon.png', iconType: 'image/png',
    });
    assert.deepEqual(Object.keys(tasks[0]), ['id', 'title', 'iconId', 'attachments', 'iconDataURL', 'iconName', 'iconType']);
    assert.deepEqual(tasks[1], { id: 't_2', iconId: 'f_gone0000001', attachments: [] });
  });

  test('without files (includeAttachments false or withoutFiles true): markers for every stored reference, inline data in full', async () => {
    const items = [{ id: 't_1', iconId: 'f_icon00000001', iconName: 'n', attachments: [{ id: 'f_att000000001', name: 'a.txt', type: 'text/plain', extra: 1 }, { name: 'i.txt', dataURL: textURL('i') }] }, { id: 't_2', iconDataURL: PNG, iconName: 'p' }];
    for (const opts of [{ includeAttachments: false }, { withoutFiles: true }]) {
      let reads = 0;
      const { tasks } = await exportItems(items, async (id) => { reads++; return store.get(id); }, opts);
      assert.equal(reads, 0, 'no record is read');
      assert.deepEqual(tasks[0], { id: 't_1', attachments: [{ name: 'a.txt', type: 'text/plain', omitted: true }, { name: 'i.txt', dataURL: textURL('i') }], iconOmitted: true });
      assert.deepEqual(tasks[1], { id: 't_2', iconDataURL: PNG, iconName: 'p', attachments: [] });
    }
  });

  test('only a file id is read (B34): any other id is a missing record, with no question', async () => {
    const asked = [];
    const { tasks } = await exportItems([{ id: 't', iconId: 'not-a-file-id', attachments: [{ id: { x: 1 }, name: 'o' }, { id: 'f_att000000001', name: 'a' }] }], async (id) => { asked.push(id); return store.get(id); });
    assert.deepEqual(asked, ['f_att000000001']);
    assert.deepEqual(tasks[0].attachments.map((a) => a.name), ['a.txt']);
    assert.equal(tasks[0].iconId, 'not-a-file-id');
  });

  test('bytes that can\'t be read: the marker, and the name in unreadable (the record\'s, else the item\'s, else "file")', async () => {
    const bad = { name: 'bad.png', type: 'image/png', blob: brokenBlob() };
    const bad2 = { name: '', type: 'text/plain', blob: brokenBlob() };
    const recs = new Map([['f_bad000000001', bad], ['f_bad000000002', bad2]]);
    const { tasks, unreadable } = await exportItems([{ id: 't', iconId: 'f_bad000000001', iconName: 'i', attachments: [{ id: 'f_bad000000002', name: 'entry.txt', type: 'text/plain' }] }], async (id) => recs.get(id));
    assert.deepEqual(unreadable, ['bad.png', 'entry.txt']);
    assert.deepEqual(tasks[0], { id: 't', attachments: [{ name: 'entry.txt', type: 'text/plain', omitted: true }], iconOmitted: true });
  });

  test('a read that rejects, and an encode that passes its deadline or aborts, mean file storage is down', async () => {
    await assert.rejects(exportItems([{ id: 't', iconId: 'f_icon00000001' }], async () => { throw new Error('closed'); }), (err) => isFilesDown(err) && !isFilesDown(new Error('x')));
    for (const name of ['TimeoutError', 'AbortError']) {
      const rec = { name: 'a', type: 'text/plain', blob: new Blob(['x']) };
      rec.blob.arrayBuffer = () => Promise.reject(Object.assign(new Error('x'), { name }));
      await assert.rejects(exportItems([{ id: 't', attachments: [{ id: 'f_att000000001' }] }], async () => rec), (err) => isFilesDown(err), name);
    }
  });

  test('the hold takes each data URL, so the file is made from parts and equals one JSON.stringify', async () => {
    const hold = exportHold();
    const { tasks } = await exportItems([{ id: 't_1', iconId: 'f_icon00000001', attachments: [{ id: 'f_att000000001' }] }], read, { hold });
    const parts = hold.parts({ version: 1, tasks });
    const text = (await Promise.all(parts.map((p) => (typeof p === 'string' ? p : p.text())))).join('');
    const direct = await exportItems([{ id: 't_1', iconId: 'f_icon00000001', attachments: [{ id: 'f_att000000001' }] }], read);
    assert.equal(text, JSON.stringify({ version: 1, tasks: direct.tasks }, null, 2));
    assert.ok(parts.some((p) => typeof p !== 'string'));
  });

  test('argument mistakes are TypeErrors', async () => {
    await assert.rejects(exportItems('x', read), { name: 'TypeError', message: /exportItems/ });
    await assert.rejects(exportItems([], 'x'), { name: 'TypeError', message: /exportItems/ });
    await assert.rejects(exportItems([], read, { includeAttachments: 'yes' }), { name: 'TypeError', message: /exportItems/ });
  });
});

describe('the export file as classic and v2 read it', () => {
  test('classic\'s import rules read the tasks of a v2 file: v2-export-v2.json\'s tasks prepare as a v1 file would', async () => {
    const v2 = recognizeFile(fixtureText('v2-export-v2.json'));
    const asV1 = { version: 1, tasks: v2.data.tasks };
    const a = await prep(v2.data);
    const b = await prep(asV1);
    assert.deepEqual(written(a), written(b));
    assert.equal(tilesView({ colors: a.tiles.colors, icons: [] }).colors.length, 2);
  });

  test('the fixture parses with parseJSON and every task is an object item the import keeps', () => {
    const data = parseJSON(fixtureText('v2-export-v2.json'));
    assert.deepEqual(Object.keys(data).slice(0, 5), ['description', 'format', 'version', 'app', 'exportedAt']);
    assert.deepEqual(Object.keys(data).slice(5), ['tasks', 'tiles', 'defaults', 'themes', 'settings']);
    assert.equal(data.tasks.every(isObj), true);
  });
});

describe('a task\'s dueTime and reminders through the import and the export (v1.4.1, item 1)', () => {
  const TASKS = [
    { id: 't_td1', title: 'Timed', due: '2026-12-24', dueTime: '09:30', reminders: [60, 1440], completed: false, updatedAt: 100 },
    { id: 't_td2', title: 'Odd list', due: '2026-12-24', dueTime: '9:30', reminders: [1440, 60, 60], completed: false, updatedAt: 100 },
    { id: 't_td3', title: 'At the time', due: '2026-12-24', dueTime: '09:00', reminders: [0], completed: false, updatedAt: 100 },
    { id: 't_td4', title: 'Cleared', due: '2026-12-24', dueTime: '', reminders: [], completed: false, updatedAt: 100 },
    { id: 't_td5', title: 'Undated, time kept', due: '', dueTime: '09:30', reminders: [60], completed: false, updatedAt: 100 },
  ];
  const ASKED = ['dueTime', 'reminders'];
  const keep = (items) => items.map((t) => JSON.stringify(Object.fromEntries(ASKED.map((k) => [k, t[k]]))));

  test('a v2 file and a v1-format file keep both on every task, the stored invalid ones byte for byte (Replace)', async () => {
    const v1 = await prep({ version: 1, tasks: TASKS });
    const v2 = await prep({ format: 'master-procrastinator', version: 2, app: '1.4.0', exportedAt: '2026-12-01T00:00:00.000Z', tasks: TASKS });
    for (const prepared of [v1, v2]) {
      const out = written(prepared);
      assert.deepEqual(keep(out), keep(TASKS));
      assert.equal(JSON.stringify(out[1].reminders), '[1440,60,60]');
      assert.equal(out[1].dueTime, '9:30');
      assert.deepEqual(out[2].reminders, [0]);
    }
  });

  test('Merge: an inserted task and a replaced one (imported newer) hold both; a conflict copy keeps them too', async () => {
    const local = { id: 't_td1', title: 'Old', due: '', completed: false, updatedAt: 50 };
    const ins = await merge([], TASKS);
    assert.deepEqual(keep(ins.list), keep(TASKS));
    const upd = await merge([local], [TASKS[0]]);
    assert.equal(upd.counts.updated, 1);
    assert.deepEqual([upd.list[0].dueTime, upd.list[0].reminders], ['09:30', [60, 1440]]);
    const conflict = await merge([{ ...TASKS[1], title: 'Local' }], [TASKS[1]]);
    assert.equal(conflict.counts.conflicts, 1);
    const copy = conflict.list.find((t) => t.importedFrom === 't_td2');
    assert.ok(copy, 'a conflict copy');
    assert.deepEqual(keep([copy]), keep([TASKS[1]]), 'the copy holds the file\'s invalid values as they were');
  });

  test('the export writes both fields as stored, invalid values and the empty ones included (with and without files)', async () => {
    for (const opts of [{}, { includeAttachments: false }]) {
      const { tasks } = await exportItems(TASKS, async () => undefined, opts);
      assert.deepEqual(keep(tasks), keep(TASKS), JSON.stringify(opts));
      assert.equal(JSON.stringify(tasks[1].reminders), '[1440,60,60]');
      assert.equal(JSON.stringify(tasks[3]).includes('"reminders":[]'), true);
    }
  });

  test('export then import is the identity on both fields', async () => {
    const { tasks } = await exportItems(TASKS, async () => undefined);
    const text = JSON.stringify({ version: 1, tasks });
    const rec = recognizeFile(text);
    const out = written(await prep(rec.data));
    assert.deepEqual(keep(out), keep(TASKS));
  });
});
