// tests/unit/core-ids.test.js (v1.2.1, item 13): src/core/ids.js. `isFileId` is classic's test (the table of
// tests/unit/store-files.test.js), `newFileId` and `newTaskId` draw 12 characters from crypto by classic's rejection
// rule, and nothing uses Math.random.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { BACKUP_ID_RE, FILE_ID_RE, backupIdOf, isBackupId, isFileId, newFileId, newTaskId, parseBackupId, randomBase36 } from '../../src/core/ids.js';

describe('isFileId (frozen: ^f_[a-z0-9]+$)', () => {
  test('accepts f_ and one or more lowercase letters or digits', () => {
    for (const id of ['f_a', 'f_0', 'f_abc123', 'f_' + 'z'.repeat(200), 'f_9x9']) assert.equal(isFileId(id), true, id);
  });

  test('refuses every other shape: a backup, a second underscore, upper case, empty tail, whitespace, a newline, a non-string', () => {
    const refused = ['', 'f_', 'f', 'F_abc', 'f_ABC', 'f_UPPER', 'f_abc_def', 'f_known_ico', 'f_unk_ref', 'b_pre2_17000', 'b_pre2_x', '__proto__',
      'toString', 'xf_abc', 'f_abc ', ' f_abc', 'f_abc\n', 'f_a-b', 'f_é', 'f_١', 'b_pre2_1', 'F_ABC'];
    for (const id of refused) assert.equal(isFileId(id), false, JSON.stringify(id));
    const nonStrings = [null, undefined, 0, 42, {}, [], ['f_a'], { toString() { return 'f_a'; } }, true];
    for (const v of nonStrings) assert.equal(isFileId(v), false, String(typeof v));
  });

  test('FILE_ID_RE is the frozen pattern', () => {
    assert.equal(FILE_ID_RE.source, '^f_[a-z0-9]+$');
  });
});

describe('newFileId and newTaskId', () => {
  test('3,000 of each are distinct and have the shape', () => {
    const files = new Set();
    const tasks = new Set();
    for (let i = 0; i < 3000; i++) {
      const f = newFileId();
      const t = newTaskId();
      assert.match(f, /^f_[a-z0-9]{12}$/);
      assert.match(t, /^t_[a-z0-9]{12}$/);
      assert.equal(isFileId(f), true);
      assert.equal(isFileId(t), false);
      files.add(f);
      tasks.add(t);
    }
    assert.equal(files.size, 3000);
    assert.equal(tasks.size, 3000);
  });

  test('Math.random is never called (a throwing stub is installed during the calls)', () => {
    const real = Math.random;
    Math.random = () => { throw new Error('Math.random is not allowed'); };
    try {
      for (let i = 0; i < 50; i++) { newFileId(); newTaskId(); randomBase36(30); }
    } finally {
      Math.random = real;
    }
  });

  test('with no source the ids come from crypto.getRandomValues: a recording stub is asked for 16 bytes and its bytes decide the id (fix loop 1, FX1-6)', () => {
    const own = Object.getOwnPropertyDescriptor(globalThis.crypto, 'getRandomValues'); // undefined: it lives on the prototype
    const asked = [];
    globalThis.crypto.getRandomValues = (arr) => {
      asked.push({ isBytes: arr instanceof Uint8Array, length: arr.length });
      for (let i = 0; i < arr.length; i++) arr[i] = i + 2 * asked.length; // the first call: 2, 3, 4 ...; the second: 4, 5, 6 ...
      return arr;
    };
    try {
      assert.equal(newFileId(), 'f_cdefghijklmn'); // bytes 2 .. 13 give c .. n
      assert.equal(newTaskId(), 't_efghijklmnop'); // bytes 4 .. 15 give e .. p
    } finally {
      if (own === undefined) delete globalThis.crypto.getRandomValues;
      else Object.defineProperty(globalThis.crypto, 'getRandomValues', own);
    }
    assert.deepEqual(asked, [{ isBytes: true, length: 16 }, { isBytes: true, length: 16 }]);
    assert.equal(typeof globalThis.crypto.getRandomValues, 'function');
    assert.equal(Object.hasOwn(globalThis.crypto, 'getRandomValues'), own !== undefined, 'the stub was left installed');
    assert.match(newFileId(), /^f_[a-z0-9]{12}$/); // the real one is back
  });

  test('a fake source decides every character: bytes 252 to 255 are skipped, 251 gives the last character, 36 wraps to the first', () => {
    const feed = [255, 254, 253, 252, 251, 36, 35, 0, 1, 2, 3, 4, 5, 6, 7, 8];
    let at = 0;
    const fill = (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = feed[at++ % feed.length]; };
    const id = newFileId(fill);
    assert.equal(id.slice(2, 8), '9a9abc'); // 251 % 36 = 35 ('9'), 36 % 36 = 0 ('a'), 35 -> '9', then 0, 1, 2
    assert.equal(id.length, 14);
    assert.equal(newTaskId(() => {}).length, 14); // a source that leaves zeros: 'aaaa...'
    assert.equal(newTaskId(() => {}), 't_aaaaaaaaaaaa');
  });

  test('bytes are drawn 16 at a time, and only as many characters as asked for are kept', () => {
    const sizes = [];
    const fill = (arr) => { sizes.push(arr.length); arr.fill(1); };
    assert.equal(randomBase36(20, fill), 'b'.repeat(20));
    assert.deepEqual(sizes, [16, 16]);
    assert.equal(randomBase36(0, fill), '');
  });

  test('every alphabet character is reachable and in order', () => {
    const fill = (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = i; };
    assert.equal(randomBase36(16, fill), 'abcdefghijklmnop');
  });

  test('argument checks name the function, a source that never gives a usable byte ends', () => {
    assert.throws(() => randomBase36(-1), { name: 'TypeError', message: /randomBase36/ });
    assert.throws(() => randomBase36(1.5), TypeError);
    assert.throws(() => randomBase36('3'), TypeError);
    assert.throws(() => randomBase36(3, 'x'), { name: 'TypeError', message: /randomBase36/ });
    assert.throws(() => randomBase36(3, (a) => a.fill(255)), /randomBase36/);
  });
});

describe('backup ids (v1.2.2, brief item 4): b_<kind>_<createdAt>', () => {
  test('BACKUP_ID_RE is the pattern of the brief', () => {
    assert.equal(BACKUP_ID_RE.source, '^b_([a-z0-9]+)_(0|[1-9][0-9]*)$');
  });

  test('isBackupId accepts a kind and a decimal timestamp with no padding', () => {
    for (const id of ['b_pre2_1765000000000', 'b_daily_0', 'b_foreign_12', 'b_a_1', 'b_x9_9007199254740991', 'b_daily_100']) {
      assert.equal(isBackupId(id), true, id);
    }
  });

  test('isBackupId refuses padding, upper case, empty parts, a suffix, a file id, a trailing newline and non-strings', () => {
    const refused = ['b_daily_01', 'b_daily_00', 'b_Daily_1', 'b__1', 'b_daily_', 'b_daily_1x', 'b_da_ily_1', 'b_daily_1_2', 'f_abc', 'f_b_1',
      'b_daily_1\n', ' b_daily_1', 'b_daily_1 ', 'b_daily_-1', 'b_daily_1.5', 'B_daily_1', 'b_daily', 'b_', '', 'xb_daily_1', 'b_é_1', 'b_daily_١'];
    for (const id of refused) assert.equal(isBackupId(id), false, JSON.stringify(id));
    for (const v of [null, undefined, 0, 5, {}, [], ['b_daily_1'], { toString() { return 'b_daily_1'; } }, true]) assert.equal(isBackupId(v), false, String(typeof v));
  });

  test('a backup id is never a file id, and a file id is never a backup id', () => {
    for (const id of ['b_pre2_1', 'b_daily_0']) {
      assert.equal(isFileId(id), false);
      assert.equal(isBackupId(id), true);
    }
    for (const id of ['f_a', 'f_pre2']) assert.equal(isBackupId(id), false);
  });

  test('backupIdOf and parseBackupId round trip', () => {
    for (const [kind, createdAt] of [['pre2', 1765000000000], ['daily', 0], ['foreign', 1], ['k9', Number.MAX_SAFE_INTEGER]]) {
      const id = backupIdOf(kind, createdAt);
      assert.equal(id, `b_${kind}_${createdAt}`);
      assert.equal(isBackupId(id), true);
      assert.deepEqual(parseBackupId(id), { kind, createdAt });
    }
  });

  test('backupIdOf refuses a bad kind and a negative, fractional, unsafe or non-number createdAt with a TypeError that names the function', () => {
    const named = (e) => e instanceof TypeError && e.message.startsWith('backupIdOf:');
    for (const kind of ['', 'Daily', 'a_b', 'a-b', 'é', 'a b', 'a\n', null, undefined, 5, {}]) assert.throws(() => backupIdOf(kind, 1), named, String(kind));
    for (const at of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1', null, undefined, 1n, {}]) {
      assert.throws(() => backupIdOf('daily', at), named, String(typeof at === 'bigint' ? 'bigint' : at));
    }
  });

  test('parseBackupId gives null for anything that is not a backup id, a timestamp beyond the safe integers included', () => {
    for (const v of ['b_daily_01', 'f_abc', '', 'b_daily_9007199254740993', 'b_daily_99999999999999999999', null, undefined, 5, {}, ['b_a_1']]) {
      assert.equal(parseBackupId(v), null, String(v));
    }
  });
});
