// tests/unit/core-bus.test.js (v1.2.1, item 14): src/core/bus.js, the in-page publish and subscribe.

import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';
import { createBus } from '../../src/core/bus.js';

afterEach(() => mock.timers.reset());

describe('the bus', () => {
  test('emit calls the listeners of a type in the order they were added, with detail as is', () => {
    const bus = createBus();
    const calls = [];
    const detail = { a: 1 };
    bus.on('x', (d) => calls.push(['a', d]));
    bus.on('x', (d) => calls.push(['b', d]));
    bus.on('y', () => calls.push(['y']));
    bus.emit('x', detail);
    assert.deepEqual(calls.map((c) => c[0]), ['a', 'b']);
    assert.equal(calls[0][1], detail);
    assert.equal(bus.listenerCount('x'), 2);
    assert.equal(bus.listenerCount('none'), 0);
    assert.equal(bus.emit('nobody', 1), undefined);
  });

  test('on returns an unsubscribe; the same function added twice is called twice and removed one at a time', () => {
    const bus = createBus();
    let n = 0;
    const f = () => n++;
    const off1 = bus.on('x', f);
    const off2 = bus.on('x', f);
    bus.emit('x');
    assert.equal(n, 2);
    off1();
    off1(); // twice is harmless
    bus.emit('x');
    assert.equal(n, 3);
    off2();
    bus.emit('x');
    assert.equal(n, 3);
    assert.equal(bus.listenerCount('x'), 0);
  });

  test('once runs a single time and its unsubscribe works before the emit', () => {
    const bus = createBus();
    const calls = [];
    bus.once('x', (d) => calls.push(d));
    const off = bus.once('x', () => calls.push('never'));
    off();
    bus.emit('x', 1);
    bus.emit('x', 2);
    assert.deepEqual(calls, [1]);
    assert.equal(bus.listenerCount('x'), 0);
  });

  test('a listener added during an emit is not called by it; one removed during it is not called if its turn has not come', () => {
    const bus = createBus();
    const calls = [];
    let offC;
    bus.on('x', () => {
      calls.push('a');
      bus.on('x', () => calls.push('late'));
      offC();
    });
    bus.on('x', () => calls.push('b'));
    offC = bus.on('x', () => calls.push('c'));
    bus.emit('x');
    assert.deepEqual(calls, ['a', 'b']);
    calls.length = 0;
    bus.emit('x');
    assert.deepEqual(calls, ['a', 'b', 'late']); // the first late listener runs now; the one a added in this emit waits
  });

  test('a listener that throws does not stop the others; its error goes to onError', () => {
    const errors = [];
    const bus = createBus({ onError: (e) => errors.push(e) });
    const calls = [];
    const boom = new Error('boom');
    bus.on('x', () => { calls.push('a'); throw boom; });
    bus.on('x', () => calls.push('b'));
    bus.emit('x');
    assert.deepEqual(calls, ['a', 'b']);
    assert.deepEqual(errors, [boom]);
  });

  test('by default the error is thrown again from a setTimeout (mock.timers), and the others still ran', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const bus = createBus();
    const calls = [];
    const boom = new Error('boom');
    bus.on('x', () => { throw boom; });
    bus.on('x', () => calls.push('b'));
    bus.emit('x');
    assert.deepEqual(calls, ['b']);
    assert.throws(() => mock.timers.tick(0), (e) => e === boom);
  });

  test('an onError that throws is thrown from a timer too, and the loop goes on', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const bus = createBus({ onError: () => { throw new Error('second'); } });
    const calls = [];
    bus.on('x', () => { throw new Error('first'); });
    bus.on('x', () => calls.push('b'));
    bus.emit('x');
    assert.deepEqual(calls, ['b']);
    assert.throws(() => mock.timers.tick(0), /second/);
  });

  test('argument checks: type is a non-empty string, listener a function, onError a function; none names a value', () => {
    const bus = createBus();
    for (const bad of ['', 1, null, undefined, {}]) {
      assert.throws(() => bus.on(bad, () => {}), { name: 'TypeError', message: /bus\.on/ });
      assert.throws(() => bus.once(bad, () => {}), { name: 'TypeError', message: /bus\.once/ });
      assert.throws(() => bus.emit(bad), { name: 'TypeError', message: /bus\.emit/ });
      assert.throws(() => bus.listenerCount(bad), { name: 'TypeError', message: /bus\.listenerCount/ });
    }
    assert.throws(() => bus.on('x', 'nope'), { name: 'TypeError', message: /listener/ });
    assert.throws(() => bus.once('x', null), TypeError);
    assert.throws(() => createBus({ onError: 'x' }), { name: 'TypeError', message: /createBus/ });
  });

  test('the bus is frozen; two buses share nothing; a type named like an Object.prototype member works', () => {
    const a = createBus();
    const b = createBus();
    assert.equal(Object.isFrozen(a), true);
    let n = 0;
    a.on('constructor', () => n++);
    a.on('__proto__', () => n++);
    b.emit('constructor');
    assert.equal(n, 0);
    a.emit('constructor');
    a.emit('__proto__');
    assert.equal(n, 2);
  });
});
