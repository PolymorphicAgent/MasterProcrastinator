// Unit tests of the file side of js/store.js (v1.1.3, brief items 1, 2, 3 and 12): the frozen formats of roadmap §4.8 and §4.12
// (the queue entry, a file id, the later-entry rule, the replace-when-unreadable rule), the cause classifier, generateFileId,
// dataURLToBlob (moved here), the put deadline, listKeyCommit with both onUnreadable rules, the processor's pure parts, the
// settle promise the processor awaits (storeSettled) and Put back's queueing. store.js runs in a vm context with fakes and a
// manual clock (tests/helpers/store-vm.js). The processor itself (js/utils.js, it needs IndexedDB) is covered by the e2e specs.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CLASSIC_DIRS } from '../helpers/paths.js';
import { loadStore, sealedLocal, sealOf, t } from '../helpers/store-vm.js';

const Q = 'mp.pendingDeletes';
const DAY = 24 * 60 * 60 * 1000;
const call = (s, expr) => s.plain(s.run(expr));

for (const dir of CLASSIC_DIRS) {
  describe(`classic in ${dir}: isFileId (frozen: ^f_[a-z0-9]+$)`, () => {
    test('accepts f_ and one or more lowercase letters or digits', () => {
      const s = loadStore({ dir });
      for (const id of ['f_a', 'f_0', 'f_abc123', 'f_' + 'z'.repeat(200), 'f_9x9']) assert.equal(s.run(`isFileId(${JSON.stringify(id)})`), true, id);
    });

    test('refuses every other shape: a backup, a second underscore, upper case, empty tail, whitespace, a newline, a non-string', () => {
      const s = loadStore({ dir });
      const refused = ['', 'f_', 'f', 'F_abc', 'f_ABC', 'f_UPPER', 'f_abc_def', 'f_known_ico', 'f_unk_ref', 'b_pre2_17000', 'b_pre2_x', '__proto__',
        'toString', 'xf_abc', 'f_abc ', ' f_abc', 'f_abc\n', 'f_a-b', 'f_é', 'f_١'];
      for (const id of refused) assert.equal(s.run(`isFileId(${JSON.stringify(id)})`), false, JSON.stringify(id));
      for (const v of ['null', 'undefined', '0', '42', '{}', '[]', '["f_a"]', '{ toString() { return "f_a"; } }', 'true']) assert.equal(s.run(`isFileId(${v})`), false, v);
    });
  });
}

describe('generateFileId', () => {
  test('every id is a file id of 12 characters after f_, over many calls, and they differ', () => {
    const s = loadStore();
    const seen = new Set();
    for (let i = 0; i < 3000; i++) {
      const id = s.run('generateFileId()');
      assert.match(id, /^f_[a-z0-9]{12}$/);
      assert.equal(s.run(`isFileId(${JSON.stringify(id)})`), true);
      seen.add(id);
    }
    assert.equal(seen.size, 3000);
  });

  test('it draws from crypto.getRandomValues and never uses Math.random (a fake source decides every character)', () => {
    const calls = [];
    const fake = { getRandomValues(arr) { calls.push(arr.length); arr.fill(0); return arr; } };
    const s = loadStore({ globals: { crypto: fake } });
    s.run('Math.random = () => { throw new Error("Math.random is not allowed"); }');
    assert.equal(s.run('generateFileId()'), 'f_aaaaaaaaaaaa');
    assert.ok(calls.length >= 1);
  });

  test('bytes of 252 and above are skipped (no modulo bias): 252..255 are never used, 251 maps to the last character', () => {
    const feed = [255, 254, 253, 252, 251, 36, 35, 0, 1, 2, 3, 4, 5, 6, 7, 8];
    let at = 0;
    const fake = { getRandomValues(arr) { for (let i = 0; i < arr.length; i++) arr[i] = feed[at++ % feed.length]; return arr; } };
    const s = loadStore({ globals: { crypto: fake } });
    const id = s.run('generateFileId()');
    // 251 % 36 = 35 ('9'), 36 % 36 = 0 ('a'), 35 % 36 = 35 ('9'), 0..8 -> 'abcdefghi'
    assert.equal(id.slice(2, 8), '9a9abc');
    assert.equal(id.length, 14);
  });
});

describe('the cause classifier (fileCauseOf)', () => {
  test('QuotaExceededError is "full"; TimeoutError, AbortError, an open failure and anything else are "unavailable"', () => {
    const s = loadStore();
    const named = (name) => `(() => { const e = new Error('x'); e.name = ${JSON.stringify(name)}; return e; })()`;
    assert.equal(s.run(`fileCauseOf(${named('QuotaExceededError')})`), 'full');
    for (const name of ['TimeoutError', 'AbortError', 'InvalidStateError', 'NotFoundError', 'UnknownError', 'SecurityError', 'Error', 'quotaexceedederror', '']) {
      assert.equal(s.run(`fileCauseOf(${named(name)})`), 'unavailable', name);
    }
    for (const v of ['null', 'undefined', '"QuotaExceededError"', '{}', '42']) assert.equal(s.run(`fileCauseOf(${v})`), 'unavailable', v);
    assert.equal(s.run(`fileCauseOf({ name: 'QuotaExceededError' })`), 'full'); // a DOMException is not an Error subclass in every realm
  });
});

describe('the put deadline', () => {
  test('5 s, and 1 s more for each started 10 MB of the blob', () => {
    const s = loadStore();
    const MB10 = 10 * 1024 * 1024;
    assert.equal(s.run('FILE_PUT_DEADLINE_MS'), 5000);
    for (const [size, ms] of [[0, 5000], [1, 6000], [MB10, 6000], [MB10 + 1, 7000], [3 * MB10, 8000], [3 * MB10 + 1, 9000], [-5, 5000], [NaN, 5000], [undefined, 5000]]) {
      assert.equal(s.run(`filePutDeadlineMs(${size})`), ms, String(size));
    }
  });
});

describe('dataURLToBlob (moved into store.js; item 4 changes how it decodes)', () => {
  test('base64 decodes to the bytes and the MIME comes from the header; no MIME gives application/octet-stream', async () => {
    const s = loadStore();
    const blob = s.run(`dataURLToBlob('data:text/plain;base64,aGk=')`);
    assert.equal(blob.type, 'text/plain');
    assert.equal(Buffer.from(await blob.arrayBuffer()).toString('latin1'), 'hi');
    assert.equal(s.run(`dataURLToBlob('data:base64,aGk=')`).type, 'application/octet-stream'); // no `:...;` in the header
    assert.equal(s.run(`dataURLToBlob('data:;base64,aGk=')`).type, ''); // an empty MIME is kept as it is (the rule is /:(.*?);/)
  });

  test('a percent-encoded data URL decodes as it did in utils.js', async () => {
    const s = loadStore();
    const blob = s.run(`dataURLToBlob('data:text/plain;charset=utf-8,hello%20there')`);
    assert.equal(await blob.text(), 'hello there');
  });
});

describe('listKeyCommit (read-modify-write of a list key)', () => {
  test('it appends to what is stored, and writes once', () => {
    const s = loadStore({ local: { k: '[{"a":1}]' } });
    const r = s.plain(s.run(`listKeyCommit('k', (list) => list.concat([{ a: 2 }]))`));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.list, [{ a: 1 }, { a: 2 }]);
    assert.equal(s.stored('k'), '[{"a":1},{"a":2}]');
    assert.equal(s.log.filter((e) => e.op === 'set').length, 1);
  });

  test('it patches the freshly read value, not an earlier one (another tab wrote in between)', () => {
    const s = loadStore({ local: { k: '[1]' } });
    s.storage.map.set('k', '[1,2]');
    s.run(`listKeyCommit('k', (list) => list.concat([3]))`);
    assert.equal(s.stored('k'), '[1,2,3]');
  });

  test('an absent key and "" both count as an empty list, and the key is created for a non-empty result', () => {
    for (const local of [{}, { k: '' }]) {
      const s = loadStore({ local });
      assert.equal(s.plain(s.run(`listKeyCommit('k', (list) => list.concat(['x']))`)).status, 'written');
      assert.equal(s.stored('k'), '["x"]');
    }
  });

  test('nothing is written for an empty result when the key is absent, "" or unreadable, and nothing when the result equals what was read', () => {
    for (const local of [{}, { k: '' }, { k: '{broken' }]) {
      const s = loadStore({ local });
      assert.equal(s.plain(s.run(`listKeyCommit('k', () => [])`)).status, 'noop');
      assert.deepEqual(s.log, []);
      assert.equal(s.stored('k'), local.k === undefined ? null : local.k);
    }
    const s = loadStore({ local: { k: '[1,2]' } });
    assert.equal(s.plain(s.run(`listKeyCommit('k', (list) => list.slice())`)).status, 'noop');
    assert.equal(s.plain(s.run(`listKeyCommit('k', () => null)`)).status, 'noop');
    assert.equal(s.plain(s.run(`listKeyCommit('k', () => undefined)`)).status, 'noop');
    assert.deepEqual(s.log, []);
  });

  test('a present key whose result is empty is written as [] (a removal that empties the queue)', () => {
    const s = loadStore({ local: { k: '[1]' } });
    assert.equal(s.plain(s.run(`listKeyCommit('k', () => [])`)).status, 'written');
    assert.equal(s.stored('k'), '[]');
  });

  test('unreadable with "replace" counts as [] (ctx.replaced says so): the write holds only the new entries', () => {
    for (const bad of ['{broken', '{"a":1}', '"text"', '42', 'null']) {
      const s = loadStore({ local: { k: bad } });
      const r = s.plain(s.run(`listKeyCommit('k', (list) => list.concat(['new']), { onUnreadable: 'replace' })`));
      assert.equal(r.status, 'written', bad);
      assert.equal(r.ctx.replaced, true, bad);
      assert.equal(s.stored('k'), '["new"]', bad);
    }
  });

  test('"replace" is the default', () => {
    const s = loadStore({ local: { k: '{broken' } });
    s.run(`listKeyCommit('k', (list) => list.concat(['new']))`);
    assert.equal(s.stored('k'), '["new"]');
  });

  test('unreadable with "skip" writes nothing, never calls apply, and returns noop', () => {
    const s = loadStore({ local: { k: '{broken' } });
    const r = s.plain(s.run(`globalThis.called = false; listKeyCommit('k', (list) => { globalThis.called = true; return []; }, { onUnreadable: 'skip' })`));
    assert.equal(r.status, 'noop');
    assert.equal(s.run('globalThis.called'), false);
    assert.equal(s.stored('k'), '{broken');
    assert.deepEqual(s.log, []);
  });

  test('a setItem that throws gives "failed" and throws nothing; a getItem that throws gives "failed" too', () => {
    const s = loadStore({ local: { k: '[1]' } });
    s.storage.failSetItem((key) => key === 'k');
    assert.equal(s.plain(s.run(`listKeyCommit('k', (list) => list.concat([2]))`)).status, 'failed');
    assert.equal(s.stored('k'), '[1]');
    const s2 = loadStore();
    s2.sandbox.localStorage.getItem = () => { throw new Error('SecurityError'); };
    assert.equal(s2.plain(s2.run(`listKeyCommit('k', (list) => list.concat([2]))`)).status, 'failed');
  });

  test('entries that are not objects stay where they are (it is a list helper, not a validator)', () => {
    const s = loadStore({ local: { k: '[null,7,"x",{"a":1}]' } });
    s.run(`listKeyCommit('k', (list) => list.concat([{ a: 2 }]))`);
    assert.equal(s.stored('k'), '[null,7,"x",{"a":1},{"a":2}]');
  });
});

for (const dir of CLASSIC_DIRS) {
  describe(`classic in ${dir}: the queue entry and the append (frozen: [{id, notBefore}], notBefore = now + 24 h)`, () => {
    test('an append adds {id, notBefore: now + 24 h} for each freed id, in the order given, with exactly those two fields', () => {
      const s = loadStore({ dir });
      s.run(`queueFileDeletes(['f_a', 'f_b'], 1000)`);
      assert.equal(s.stored(Q), JSON.stringify([{ id: 'f_a', notBefore: 1000 + DAY }, { id: 'f_b', notBefore: 1000 + DAY }]));
    });

    test('the default time is Date.now(): notBefore lies 24 h after the call', () => {
      const s = loadStore({ dir });
      const before = Date.now();
      s.run(`queueFileDeletes(['f_a'])`);
      const after = Date.now();
      const [e] = JSON.parse(s.stored(Q));
      assert.ok(e.notBefore >= before + DAY && e.notBefore <= after + DAY);
    });

    test('an id already queued is appended again (once per action), and the existing entries are never changed or removed', () => {
      const existing = [{ id: 'f_a', notBefore: 5 }, { id: 'f_b', notBefore: 6 }];
      const s = loadStore({ dir, local: { [Q]: JSON.stringify(existing) } });
      s.run(`queueFileDeletes(['f_a'], 100)`);
      assert.deepEqual(JSON.parse(s.stored(Q)), [...existing, { id: 'f_a', notBefore: 100 + DAY }]);
    });

    test('one action queues each id once, even when it lists it twice; ids that are not file ids are never queued', () => {
      const s = loadStore({ dir });
      s.run(`queueFileDeletes(['f_a', 'f_a', 'b_pre2_1', 'f_UPPER', '', null, undefined, 7, 'f_a_b', 'f_c'], 1)`);
      assert.deepEqual(JSON.parse(s.stored(Q)).map((e) => e.id), ['f_a', 'f_c']);
    });

    test('nothing to queue writes nothing and does not create the key', () => {
      const s = loadStore({ dir });
      for (const ids of [[], ['b_x'], [null], new Set()]) assert.equal(s.plain(s.run(`queueFileDeletes(${JSON.stringify([...ids])}, 1)`)).status, 'noop');
      assert.deepEqual(s.log, []);
      assert.equal(s.stored(Q), null);
    });

    test('a set of ids works as well as an array', () => {
      const s = loadStore({ dir });
      s.run(`queueFileDeletes(new Set(['f_a', 'f_b']), 1)`);
      assert.deepEqual(JSON.parse(s.stored(Q)).map((e) => e.id), ['f_a', 'f_b']);
    });

    test('a malformed queue is replaced by an array holding only the new entries, and it is logged (frozen: never blocks an action)', () => {
      for (const bad of ['{broken', '{"id":"f_old","notBefore":1}', '"x"', '12']) {
        const s = loadStore({ dir, local: { [Q]: bad } });
        const r = s.plain(s.run(`queueFileDeletes(['f_a'], 1)`));
        assert.equal(r.status, 'written', bad);
        assert.deepEqual(JSON.parse(s.stored(Q)), [{ id: 'f_a', notBefore: 1 + DAY }], bad);
        assert.equal(s.warns.length, 1, bad);
        assert.match(String(s.warns[0][0]), /mp\.pendingDeletes/);
      }
    });

    test('"" counts as an empty queue: it is filled without a warning', () => {
      const s = loadStore({ dir, local: { [Q]: '' } });
      s.run(`queueFileDeletes(['f_a'], 1)`);
      assert.deepEqual(JSON.parse(s.stored(Q)), [{ id: 'f_a', notBefore: 1 + DAY }]);
      assert.deepEqual(s.warns, []);
    });

    test('a failing write throws nothing, alerts nothing and only warns (the orphan is accepted)', () => {
      const s = loadStore({ dir });
      s.storage.failSetItem((key) => key === Q);
      const r = s.plain(s.run(`queueFileDeletes(['f_a'], 1)`));
      assert.equal(r.status, 'failed');
      assert.equal(s.warns.length, 1);
      assert.deepEqual(s.alerts, []);
      assert.deepEqual(s.confirms, []);
      assert.equal(s.stored(Q), null);
    });

    test('filesFreed: the candidates that the written list no longer references, file ids only; queueFreedFiles queues those', () => {
      const s = loadStore({ dir });
      const list = [t('t_1', 'one', { iconId: 'f_keep', attachments: [{ id: 'f_att', name: 'a', type: 'x' }] })];
      assert.deepEqual(call(s, `filesFreed(['f_keep', 'f_gone', 'f_att', 'b_x', 'f_gone2', null], ${JSON.stringify(list)})`), ['f_gone', 'f_gone2']);
      s.run(`queueFreedFiles(new Set(['f_keep', 'f_gone', 'f_att']), ${JSON.stringify(list)})`);
      assert.deepEqual(JSON.parse(s.stored(Q)).map((e) => e.id), ['f_gone']);
      s.run(`queueFreedFiles(['f_keep'], ${JSON.stringify(list)})`);
      assert.equal(JSON.parse(s.stored(Q)).length, 1); // nothing freed, nothing appended
    });
  });
}

describe('the processor\'s pure parts', () => {
  const NOW = 1_000_000;

  test('planDueDeletes: due entries in queue order, well-formed future ones in neither list, and the dropped shapes by their JSON text', () => {
    const s = loadStore();
    const queue = [
      { id: 'f_due1', notBefore: NOW },             // due exactly now
      { id: 'f_future', notBefore: NOW + 1 },       // not due
      { id: 'f_due2', notBefore: NOW - 5000 },
      { id: 'b_pre2_x', notBefore: 1 },             // not a file id
      { id: 'f_UPPER', notBefore: 1 },
      { id: 'f_ok', notBefore: '5' },               // notBefore is not a number
      { id: 'f_ok', notBefore: null },
      { id: 'f_ok' },
      { notBefore: 1 },
      { id: 'f_ok', notBefore: NaN },               // JSON turns NaN into null
      null, 7, 'f_x', [], [{ id: 'f_a', notBefore: 1 }],
      { id: 'f_extra', notBefore: NOW - 1, more: true }, // extra fields are fine
    ];
    const plan = call(s, `planDueDeletes(JSON.parse(${JSON.stringify(JSON.stringify(queue))}), ${NOW})`);
    assert.deepEqual(plan.due, [{ id: 'f_due1', notBefore: NOW }, { id: 'f_due2', notBefore: NOW - 5000 }, { id: 'f_extra', notBefore: NOW - 1 }]);
    assert.deepEqual(plan.dropped, [
      '{"id":"b_pre2_x","notBefore":1}', '{"id":"f_UPPER","notBefore":1}', '{"id":"f_ok","notBefore":"5"}', '{"id":"f_ok","notBefore":null}',
      '{"id":"f_ok"}', '{"notBefore":1}', '{"id":"f_ok","notBefore":null}', 'null', '7', '"f_x"', '[]', '[{"id":"f_a","notBefore":1}]',
    ]);
  });

  test('planDueDeletes: an Infinity notBefore (not finite; JSON cannot hold it, but a caller can) is dropped', () => {
    const s = loadStore();
    const plan = call(s, `planDueDeletes([{ id: 'f_a', notBefore: Infinity }, { id: 'f_b', notBefore: -Infinity }], 5)`);
    assert.deepEqual(plan.due, []);
    assert.equal(plan.dropped.length, 2);
  });

  test('planDueDeletes: an empty queue, or one with nothing due and nothing to drop, plans nothing', () => {
    const s = loadStore();
    assert.deepEqual(call(s, 'planDueDeletes([], 5)'), { due: [], dropped: [] });
    assert.deepEqual(call(s, `planDueDeletes([{ id: 'f_a', notBefore: 6 }], 5)`), { due: [], dropped: [] });
  });

  test('the later-entry rule: one due entry and one future entry for the same id, wherever the future one sits', () => {
    const s = loadStore();
    const due = { id: 'f_a', notBefore: NOW - 10 };
    const future = { id: 'f_a', notBefore: NOW + 10 };
    for (const queue of [[due, future], [future, due], [due, { id: 'f_b', notBefore: 1 }, future]]) {
      assert.equal(s.run(`queueHoldsLaterEntry(${JSON.stringify(queue)}, 'f_a', ${NOW})`), true);
    }
    assert.equal(s.run(`queueHoldsLaterEntry([${JSON.stringify(due)}], 'f_a', ${NOW})`), false);
    assert.equal(s.run(`queueHoldsLaterEntry([${JSON.stringify(due)}, { id: 'f_b', notBefore: ${NOW + 99} }], 'f_a', ${NOW})`), false); // another id's
    assert.equal(s.run(`queueHoldsLaterEntry([{ id: 'f_a', notBefore: ${NOW} }], 'f_a', ${NOW})`), false); // due now is not the future
    assert.equal(s.run(`queueHoldsLaterEntry([{ id: 'f_a', notBefore: ${NOW + 1} }], 'f_a', ${NOW})`), true);
    assert.equal(s.run(`queueHoldsLaterEntry([{ id: 'f_a', notBefore: 'x' }, { id: 'f_a' }, null], 'f_a', ${NOW})`), false); // malformed ones hold nothing
    assert.equal(s.run(`queueHoldsLaterEntry([], 'f_a', ${NOW})`), false);
  });

  test('removeQueueEntries: a done entry is removed by (id, notBefore); the future entry for the same id stays', () => {
    const s = loadStore();
    const due = { id: 'f_a', notBefore: NOW - 10 };
    const future = { id: 'f_a', notBefore: NOW + 10 };
    assert.deepEqual(call(s, `removeQueueEntries(${JSON.stringify([due, future])}, [${JSON.stringify(due)}], [])`), [future]);
    assert.deepEqual(call(s, `removeQueueEntries(${JSON.stringify([future, due])}, [${JSON.stringify(due)}], [])`), [future]);
  });

  test('removeQueueEntries: the fresh queue decides: entries appended meanwhile stay, and each processed entry removes one occurrence only', () => {
    const s = loadStore();
    const e = { id: 'f_a', notBefore: 50 };
    const fresh = [e, { id: 'f_new', notBefore: 999 }, e, { id: 'f_a', notBefore: 51 }];
    assert.deepEqual(call(s, `removeQueueEntries(${JSON.stringify(fresh)}, [${JSON.stringify(e)}], [])`), [fresh[1], e, fresh[3]]);
    assert.deepEqual(call(s, `removeQueueEntries(${JSON.stringify(fresh)}, [${JSON.stringify(e)}, ${JSON.stringify(e)}], [])`), [fresh[1], fresh[3]]);
    assert.deepEqual(call(s, `removeQueueEntries(${JSON.stringify(fresh)}, [{ id: 'f_zz', notBefore: 50 }], [])`), fresh); // not there: nothing happens
  });

  test('removeQueueEntries: dropped entries are removed by their JSON text, one occurrence per processed entry', () => {
    const s = loadStore();
    const junk = { id: 'b_pre2_x', notBefore: 1 };
    const fresh = [junk, null, 7, junk, { id: 'f_a', notBefore: 5 }, '"x"'];
    const texts = [JSON.stringify(junk), 'null', '7'];
    assert.deepEqual(call(s, `removeQueueEntries(${JSON.stringify(fresh)}, [], ${JSON.stringify(texts)})`), [junk, { id: 'f_a', notBefore: 5 }, '"x"']);
  });

  test('removeQueueEntries does not change its argument', () => {
    const s = loadStore();
    s.run(`globalThis.q = [{ id: 'f_a', notBefore: 1 }]; removeQueueEntries(globalThis.q, [{ id: 'f_a', notBefore: 1 }], [])`);
    assert.equal(s.run('globalThis.q.length'), 1);
  });

  test('readProtectedFiles: absent is fine and empty; an array of strings is the set; "" and anything that is not an array is not ok', () => {
    const P = 'mp.protectedFiles';
    assert.deepEqual(call(loadStore(), '({ ok: readProtectedFiles().ok, ids: [...readProtectedFiles().ids] })'), { ok: true, ids: [] });
    const set = (raw) => call(loadStore({ local: { [P]: raw } }), '({ ok: readProtectedFiles().ok, ids: [...readProtectedFiles().ids] })');
    assert.deepEqual(set('["f_a","f_b",7,null,{}]'), { ok: true, ids: ['f_a', 'f_b'] });
    assert.deepEqual(set('[]'), { ok: true, ids: [] });
    for (const bad of ['', '{broken', '{"f_a":1}', '"f_a"', '12', 'null']) assert.equal(set(bad).ok, false, JSON.stringify(bad));
  });
});

describe('storeSettled (the processor awaits it before every read)', () => {
  /** Run an async step in the context and say whether its promise has resolved so far. */
  function watch(s, name) {
    s.run(`globalThis.${name} = false; storeSettled().then(() => { globalThis.${name} = true; })`);
    return () => s.run(`globalThis.${name}`);
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  test('with no dialog in the last 250 ms it resolves at once, with no timer', async () => {
    const s = loadStore();
    const resolved = watch(s, 'a');
    await tick();
    assert.equal(resolved(), true);
    assert.equal(s.pendingTimers(), 0);
  });

  test('after a dialog it waits for a timer and resolves when 250 ms have passed since the close', async () => {
    const s = loadStore();
    s.run(`storeDialog('alert', 'x')`);
    const resolved = watch(s, 'a');
    await tick();
    assert.equal(resolved(), false);
    s.advance(249);
    await tick();
    assert.equal(resolved(), false);
    s.advance(1);
    await tick();
    assert.equal(resolved(), true);
  });

  test('a second dialog that closes while it waits gives its own settle: it resolves 250 ms after that close', async () => {
    const s = loadStore();
    s.run(`storeDialog('alert', 'one')`);
    const resolved = watch(s, 'a');
    s.advance(200);
    s.run(`storeDialog('alert', 'two')`); // closes at 200
    s.advance(60); // the first timer (250) fires: the settle is still held by the second dialog
    await tick();
    assert.equal(resolved(), false);
    s.advance(189); // 449: one ms short of 200 + 250
    await tick();
    assert.equal(resolved(), false);
    s.advance(1);
    await tick();
    assert.equal(resolved(), true);
  });

  test('a dialog that closes in the very task where the timer fires still holds it (the timer checks again)', async () => {
    const s = loadStore();
    s.run(`storeDialog('alert', 'one')`);
    const resolved = watch(s, 'a');
    s.advance(250);
    await tick();
    assert.equal(resolved(), true);
    // and a later wait starts a new settle
    s.run(`storeDialog('confirm', 'again')`);
    const second = watch(s, 'b');
    await tick();
    assert.equal(second(), false);
    s.advance(250);
    await tick();
    assert.equal(second(), true);
  });
});

describe('Put back queues what it overwrote (§4.8, B8)', () => {
  const L1 = [t('t_1', 'one', { iconId: 'f_kept' }), t('t_2', 'two')];
  const tab = (extra = {}) => loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, ...extra });
  const oldTabWrites = (s, list) => s.storage.map.set('hw.tasks', JSON.stringify(list));
  function openQuestion(s, oldList) {
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', JSON.stringify(oldList)]]);
    s.advance(250);
    assert.equal(s.questionOpen(), true);
  }
  const OLD = [t('t_1', 'one', { iconId: 'f_kept' }), t('t_3', 'added by the old tab', { attachments: [{ id: 'f_new', name: 'a', type: 'x' }] }), t('t_4', 'with an icon', { iconId: 'f_ico' })];

  test('Put back queues the ids of the list it overwrote that the list put back no longer references, with notBefore 24 h ahead', () => {
    const s = tab();
    openQuestion(s, OLD);
    const before = Date.now();
    s.answer(true);
    const queue = JSON.parse(s.stored(Q));
    assert.deepEqual(queue.map((e) => e.id), ['f_new', 'f_ico']); // f_kept is on the list put back
    for (const e of queue) assert.ok(e.notBefore >= before + DAY && e.notBefore <= Date.now() + DAY);
    assert.deepEqual(Object.keys(queue[0]).sort(), ['id', 'notBefore']);
  });

  test('Keep queues nothing', () => {
    const s = tab();
    openQuestion(s, OLD);
    s.answer(false);
    assert.equal(s.stored(Q), null);
  });

  test('a Put back whose write fails queues nothing', () => {
    const s = tab();
    openQuestion(s, OLD);
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.answer(true);
    assert.equal(s.stored(Q), null);
  });

  test('an answer that adopts a list a 1.1 tab resolved queues nothing', () => {
    const s = tab();
    openQuestion(s, OLD);
    const raw = JSON.stringify([t('t_9', 'from a 1.1 tab')]);
    s.storage.map.set('hw.tasksSeal', sealOf(raw)); // silent: no event reached the tab
    s.storage.map.set('hw.tasks', raw);
    s.answer(true);
    s.advance(250); // the answer is held, and decided on the re-check's read (B29)
    assert.equal(s.questionOpen(), false);
    assert.equal(s.stored(Q), null);
  });

  test('a failing queue write does not undo or block the Put back: the list is back, the question is closed, and only a warning is logged', () => {
    const s = tab();
    openQuestion(s, OLD);
    s.storage.failSetItem((key) => key === Q);
    s.answer(true);
    assert.equal(s.stored(), JSON.stringify(L1));
    assert.equal(s.questionOpen(), false);
    assert.equal(s.warns.length, 1);
    assert.deepEqual(s.alerts, []);
  });

  test('the queue is appended to, not replaced, and a malformed one is replaced', () => {
    const s = tab({ local: { ...sealedLocal(L1), [Q]: '[{"id":"f_old","notBefore":9}]' } });
    openQuestion(s, OLD);
    s.answer(true);
    assert.deepEqual(JSON.parse(s.stored(Q)).map((e) => e.id), ['f_old', 'f_new', 'f_ico']);
    const bad = tab({ local: { ...sealedLocal(L1), [Q]: '{broken' } });
    openQuestion(bad, OLD);
    bad.answer(true);
    assert.deepEqual(JSON.parse(bad.stored(Q)).map((e) => e.id), ['f_new', 'f_ico']);
  });
});
