// tests/unit/fake-storage.test.js (v1.2.1, item 7): the fake Web Storage for several tabs keeps the Web Storage rules
// that src/core/adapters.js and the later stores depend on: string conversion, no event for a no-op, the quota, one
// event per change to every tab but the writer, the two delivery modes, writes by a tab outside the test, failWrites,
// the log, and that a direct write to origin.map is silent.

import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';
import { createFakeOrigin } from '../helpers/fake-storage.js';

afterEach(() => mock.timers.reset());

function record(tab) {
  const seen = [];
  tab.events.addEventListener('storage', (e) => {
    seen.push({ key: e.key, oldValue: e.oldValue, newValue: e.newValue, area: e.storageArea });
  });
  return seen;
}

async function drain() {
  mock.timers.tick(0);
  await new Promise((r) => setImmediate(r));
}

describe('Web Storage rules', () => {
  test('keys and values go through String(); getItem of an absent key is null', () => {
    const o = createFakeOrigin();
    const { storage } = o.tab('A');
    storage.setItem(1, 2);
    storage.setItem(null, undefined);
    assert.equal(storage.getItem('1'), '2');
    assert.equal(storage.getItem(1), '2');
    assert.equal(storage.getItem('null'), 'undefined');
    assert.equal(storage.getItem('nope'), null);
    assert.equal(o.map.get('1'), '2');
  });

  test('key(i) and length follow insertion order; key out of range is null', () => {
    const o = createFakeOrigin({ initial: { b: '1', a: '2' } });
    const { storage } = o.tab('A');
    assert.equal(storage.length, 2);
    assert.equal(storage.key(0), 'b');
    assert.equal(storage.key(1), 'a');
    assert.equal(storage.key(2), null);
    storage.setItem('c', '3');
    storage.removeItem('b');
    assert.equal(storage.length, 2);
    assert.deepEqual([storage.key(0), storage.key(1)], ['a', 'c']);
  });

  test('a call with too few arguments is a TypeError', () => {
    const { storage } = createFakeOrigin().tab('A');
    assert.throws(() => storage.setItem('k'), TypeError);
    assert.throws(() => storage.getItem(), TypeError);
    assert.throws(() => storage.removeItem(), TypeError);
    assert.throws(() => storage.key(), TypeError);
  });

  test('clear empties the storage; a tab with the same label is the same tab', () => {
    const o = createFakeOrigin({ initial: { a: '1' } });
    const a = o.tab('A');
    assert.equal(o.tab('A'), a);
    a.storage.clear();
    assert.equal(a.storage.length, 0);
    assert.equal(o.map.size, 0);
  });

  test('the same storage is shared by every tab of the origin', () => {
    const o = createFakeOrigin();
    o.tab('A').storage.setItem('k', 'v');
    assert.equal(o.tab('B').storage.getItem('k'), 'v');
  });
});

describe('the quota', () => {
  test('the size is the sum of key.length + value.length; over quotaChars throws QuotaExceededError and changes nothing', () => {
    const o = createFakeOrigin({ quotaChars: 10 });
    const { storage } = o.tab('A');
    storage.setItem('ab', '123456'); // 8
    assert.throws(
      () => storage.setItem('c', '12'), // 8 + 3 = 11
      (e) => e instanceof DOMException && e.name === 'QuotaExceededError',
    );
    assert.equal(storage.getItem('c'), null);
    assert.equal(o.map.size, 1);
    storage.setItem('c', '1'); // 8 + 2 = 10, exactly the quota
    assert.equal(storage.getItem('c'), '1');
  });

  test('replacing a value counts the new size, not the sum of old and new', () => {
    const o = createFakeOrigin({ quotaChars: 10 });
    const { storage } = o.tab('A');
    storage.setItem('k', '12345678'); // 9
    storage.setItem('k', '123456789'); // 10: fits (a sum of old and new would be 19)
    assert.equal(storage.getItem('k'), '123456789');
    assert.throws(() => storage.setItem('k', '1234567890'), { name: 'QuotaExceededError' }); // 11
    assert.equal(storage.getItem('k'), '123456789');
    storage.setItem('k', '1');
    assert.equal(storage.getItem('k'), '1');
  });

  test('a refused write keeps the old value, sends no event and writes no log line', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin({ quotaChars: 5 });
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    a.storage.setItem('k', 'v'); // 2
    await drain();
    bSeen.length = 0;
    o.log.length = 0;
    assert.throws(() => a.storage.setItem('k', 'vvvvvv'), { name: 'QuotaExceededError' });
    await drain();
    assert.equal(a.storage.getItem('k'), 'v');
    assert.equal(bSeen.length, 0);
    assert.equal(o.log.length, 0);
  });
});

describe('events', () => {
  test('a change goes to every other tab, never the writer, with key, oldValue, newValue and storageArea', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    const a = o.tab('A');
    const b = o.tab('B');
    const c = o.tab('C');
    const aSeen = record(a);
    const bSeen = record(b);
    const cSeen = record(c);
    a.storage.setItem('k', 'v1');
    a.storage.setItem('k', 'v2');
    a.storage.removeItem('k');
    await drain();
    assert.equal(aSeen.length, 0, 'the writer gets no event');
    assert.deepEqual(
      bSeen.map(({ key, oldValue, newValue }) => ({ key, oldValue, newValue })),
      [
        { key: 'k', oldValue: null, newValue: 'v1' },
        { key: 'k', oldValue: 'v1', newValue: 'v2' },
        { key: 'k', oldValue: 'v2', newValue: null },
      ],
    );
    assert.equal(bSeen[0].area, b.storage);
    assert.equal(cSeen[0].area, c.storage);
    assert.notEqual(bSeen[0].area, cSeen[0].area);
    assert.equal(cSeen.length, 3);
  });

  test('the event is an Event of type storage with own properties', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    const a = o.tab('A');
    const b = o.tab('B');
    let seen;
    b.events.addEventListener('storage', (e) => {
      seen = e;
    });
    a.storage.setItem('k', 'v');
    await drain();
    assert.ok(seen instanceof Event);
    assert.equal(seen.type, 'storage');
    for (const p of ['key', 'oldValue', 'newValue', 'storageArea']) assert.ok(Object.hasOwn(seen, p), p);
  });

  test('no event for the value already stored, for removing an absent key, or for clearing nothing', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin({ initial: { k: 'v' } });
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    a.storage.setItem('k', 'v');
    a.storage.removeItem('absent');
    await drain();
    assert.equal(bSeen.length, 0);
    assert.deepEqual(o.log, []);
    o.map.clear();
    a.storage.clear();
    await drain();
    assert.equal(bSeen.length, 0);
  });

  test('clear() sends one event with key null', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin({ initial: { a: '1', b: '2' } });
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    a.storage.clear();
    await drain();
    assert.equal(bSeen.length, 1);
    assert.equal(bSeen[0].key, null);
    assert.equal(bSeen[0].oldValue, null);
    assert.equal(bSeen[0].newValue, null);
  });

  test('a tab created later gets no event for an earlier change', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    const a = o.tab('A');
    o.tab('B');
    a.storage.setItem('k', 'v');
    const lateSeen = record(o.tab('C'));
    await drain();
    assert.equal(lateSeen.length, 0);
  });
});

describe('delivery', () => {
  test("'task' (the default) delivers each change in its own timer, in order, and not before", async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    assert.equal(o.delivery, 'task');
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    a.storage.setItem('k', '1');
    a.storage.setItem('k', '2');
    await Promise.resolve();
    assert.equal(bSeen.length, 0, 'nothing is delivered synchronously or in a microtask');
    mock.timers.tick(0);
    assert.deepEqual(
      bSeen.map((e) => e.newValue),
      ['1', '2'],
    );
  });

  test("'hold' keeps events until release(), which delivers them in order, synchronously; pending() counts them", async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin({ delivery: 'hold' });
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    const cSeen = record(o.tab('C'));
    a.storage.setItem('k', '1');
    a.storage.removeItem('k');
    assert.equal(o.pending(), 4, 'two changes, two receiving tabs');
    await drain();
    assert.equal(bSeen.length, 0);
    o.release();
    assert.equal(o.pending(), 0);
    assert.deepEqual(
      bSeen.map((e) => e.newValue),
      ['1', null],
    );
    assert.equal(cSeen.length, 2);
    o.release();
    assert.equal(bSeen.length, 2, 'a second release delivers nothing again');
  });

  test('delivery can be changed at any time; an unknown mode is a TypeError', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    o.delivery = 'hold';
    a.storage.setItem('k', '1');
    o.delivery = 'task';
    a.storage.setItem('k', '2');
    await drain();
    assert.deepEqual(
      bSeen.map((e) => e.newValue),
      ['2'],
    );
    o.release();
    assert.deepEqual(
      bSeen.map((e) => e.newValue),
      ['2', '1'],
    );
    assert.throws(() => {
      o.delivery = 'soon';
    }, TypeError);
    assert.throws(() => createFakeOrigin({ delivery: 'soon' }), TypeError);
  });
});

describe('a write outside the test\'s tabs, and a silent write', () => {
  test('origin.write sends events to every tab, null removes, and the log has tab null', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    const aSeen = record(o.tab('A'));
    const bSeen = record(o.tab('B'));
    o.write('k', 'v');
    o.write('k', 'v'); // no change
    o.write('k', null);
    o.write('k', null); // absent
    await drain();
    for (const seen of [aSeen, bSeen]) {
      assert.deepEqual(
        seen.map(({ key, oldValue, newValue }) => [key, oldValue, newValue]),
        [
          ['k', null, 'v'],
          ['k', 'v', null],
        ],
      );
    }
    assert.deepEqual(o.log, [
      { tab: null, op: 'set', key: 'k', value: 'v' },
      { tab: null, op: 'remove', key: 'k', value: null },
    ]);
  });

  test('origin.clear sends a key-less event to every tab', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin({ initial: { a: '1' } });
    const aSeen = record(o.tab('A'));
    o.clear();
    await drain();
    assert.equal(aSeen.length, 1);
    assert.equal(aSeen[0].key, null);
    assert.equal(o.map.size, 0);
  });

  test('a write to origin.map itself sends no event and writes no log line', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin();
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    o.map.set('gap', 'x');
    await drain();
    assert.equal(a.storage.getItem('gap'), 'x');
    assert.equal(bSeen.length, 0);
    assert.equal(o.log.length, 0);
  });

  test('origin.write is not refused by the quota or by failWrites', () => {
    const o = createFakeOrigin({ quotaChars: 3 });
    o.failWrites(() => true);
    o.write('long-key', 'long-value');
    assert.equal(o.map.get('long-key'), 'long-value');
  });
});

describe('failWrites and the log', () => {
  test('failWrites(predicate) throws QuotaExceededError for the matching setItem and changes nothing; null clears it', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const o = createFakeOrigin({ initial: { 'hw.tasks': '[]' } });
    const a = o.tab('A');
    const bSeen = record(o.tab('B'));
    const calls = [];
    o.failWrites((w) => {
      calls.push(w);
      return w.key === 'hw.tasks';
    });
    assert.throws(() => a.storage.setItem('hw.tasks', '[1]'), { name: 'QuotaExceededError' });
    assert.equal(a.storage.getItem('hw.tasks'), '[]');
    a.storage.setItem('other', 'ok');
    await drain();
    assert.deepEqual(calls[0], { tab: 'A', key: 'hw.tasks', value: '[1]', oldValue: '[]' });
    assert.equal(calls[1].oldValue, null);
    assert.deepEqual(
      bSeen.map((e) => e.key),
      ['other'],
    );
    assert.deepEqual(
      o.log.map((l) => l.key),
      ['other'],
    );
    o.failWrites(null);
    a.storage.setItem('hw.tasks', '[1]');
    assert.equal(a.storage.getItem('hw.tasks'), '[1]');
    assert.throws(() => o.failWrites('yes'), TypeError);
  });

  test('log holds { tab, op, key, value } for every change that happened, in order', () => {
    const o = createFakeOrigin();
    const a = o.tab('A');
    const b = o.tab('B');
    a.storage.setItem('k', '1');
    b.storage.setItem('k', '2');
    b.storage.removeItem('k');
    a.storage.clear(); // nothing to clear
    a.storage.setItem('z', '9');
    b.storage.clear();
    assert.deepEqual(o.log, [
      { tab: 'A', op: 'set', key: 'k', value: '1' },
      { tab: 'B', op: 'set', key: 'k', value: '2' },
      { tab: 'B', op: 'remove', key: 'k', value: null },
      { tab: 'A', op: 'set', key: 'z', value: '9' },
      { tab: 'B', op: 'clear', key: null, value: null },
    ]);
  });
});
