// Unit tests of a draw that throws (v1.1.3, R1): every storeUI.render() of js/store.js goes through storeDraw, which catches the
// error and throws it again from a timer, so a draw error never skips what follows the draw: the commit's `done`, the drain of the
// queue, the busy state, the notices and the end of a seal decision. One test for each call site of the helper: the write of a commit,
// its failed write (no `revertOnFail`), an adoption (storeSync, and the end of a decision), the Put back question's own draw, the
// Keep answer, the flush of a draw a drag deferred, and the load's decision. store.js runs in a vm context with fakes and a manual
// clock (tests/helpers/store-vm.js); the page's draw is replaced by one that records itself and throws.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadStore, sealedLocal, sealOf, t } from '../helpers/store-vm.js';

const L1 = [t('t_1', 'one'), t('t_2', 'two')];
const SEAL = 'hw.tasksSeal';
const push = (id, title) => `tasksCommit({ name: 'x', apply(list) { list.push({ id: ${JSON.stringify(id)}, title: ${JSON.stringify(title)} }); return list; }, done(r) { (globalThis.results ||= []).push(r.status); } })`;
const results = (s) => s.plain(s.run('globalThis.results || []'));
const draws = (s) => s.events.filter((e) => e === 'render').length;
/** A tab that holds L1 sealed, with a draw that throws every time. */
function tab(extra = {}) {
  const s = loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, ...extra });
  s.run(`storeUI.render = () => { events.push('render'); throw new Error('the draw threw'); }`);
  return s;
}
/** Run the due timers, collecting each error that a timer throws (the rethrown draw errors); the clock moves by `ms` once. */
function advanceCollect(s, ms) {
  const errors = [];
  let step = ms;
  for (;;) {
    try {
      s.advance(step);
      return errors;
    } catch (error) {
      errors.push(error.message);
      step = 0;
    }
  }
}
/** Another 1.1 tab writes a list: its seal first, then the list. */
const tabWrites = (s, list, { silent = false } = {}) => {
  const raw = JSON.stringify(list);
  if (silent) {
    s.storage.map.set(SEAL, sealOf(raw));
    s.storage.map.set('hw.tasks', raw);
  } else {
    s.other([[SEAL, sealOf(raw)], ['hw.tasks', raw]]); // v1.1.4: the two events reach the tab
  }
};
/** An older tab replaces the list and leaves the seal as it was. */
const oldTabWrites = (s, list) => s.storage.map.set('hw.tasks', JSON.stringify(list));

describe('the draw of a commit that wrote', () => {
  test('done still gets "written" with the list, the error comes out of a timer, and a commit queued behind it runs', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.run(`storeDialog('alert', 'x')`); // the settle: both commits wait in the queue
    s.run(push('t_a', 'first'));
    s.run(push('t_b', 'second'));
    assert.deepEqual(results(s), []);
    const errors = advanceCollect(s, 250);
    assert.deepEqual(results(s), ['written', 'written']);
    assert.deepEqual(errors, ['the draw threw', 'the draw threw']); // thrown again from timers, not swallowed
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_a', 't_b']);
    assert.ok(s.events.includes('idle')); // the busy state ended
  });

  test('the commit itself returns its result and throws nothing', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    const result = s.plain(s.run(push('t_a', 'first')));
    assert.equal(result.status, 'written');
    assert.deepEqual(result.list.map((x) => x.id), ['t_1', 't_2', 't_a']); // `done` gets the same list
    assert.deepEqual(results(s), ['written']);
    assert.equal(draws(s), 1);
  });
});

describe('the draw of a failed write (no revertOnFail)', () => {
  test('the write-failed alert and done still run after the draw threw', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.run(push('t_a', 'first'));
    assert.deepEqual(results(s), ['failed']);
    assert.ok(s.events.includes('writeFailed'));
    assert.ok(s.events.indexOf('writeFailed') > s.events.indexOf('render')); // after the draw that threw
    assert.deepEqual(advanceCollect(s, 0), ['the draw threw']);
  });
});

describe('the draw of an adoption', () => {
  test('storeSync adopts the stored list, and the error of the draw comes out of a timer, not out of storeSync', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    tabWrites(s, [...L1, t('t_3', 'from B')]); // the pair's events reach the tab; storeSync does not throw
    assert.deepEqual(s.titles(), ['one', 'two', 'from B']);
    // both events of the pair are handed over after both writes: each one's storeSync adopts the stored list and draws it
    assert.deepEqual(advanceCollect(s, 0), ['the draw threw', 'the draw threw']);
  });

  test('the end of a decision: an adoption whose draw throws still ends the decision and drains the queue', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_old', 'old')]); // a mismatch: the next mutation is queued behind the re-read
    s.run(push('t_a', 'mine'));
    assert.deepEqual(results(s), []);
    tabWrites(s, [...L1, t('t_3', 'from B')]); // both of the other tab's writes land before the re-read: an ordinary change
    const errors = advanceCollect(s, 250);
    assert.equal(s.run('storeDeciding'), false);
    assert.deepEqual(results(s), ['written']); // the queued mutation ran on the adopted list
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_3', 't_a']);
    assert.equal(errors.length, 2); // the adoption's draw and the mutation's
  });
});

describe('the draw before the Put back question and the Keep answer', () => {
  test('the question still opens when the draw before it throws', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', JSON.stringify([t('t_old', 'old')])]]); // the old tab's write and its event
    const errors = advanceCollect(s, 250);
    assert.equal(s.questionOpen(), true);
    assert.equal(s.questions.length, 1);
    assert.deepEqual(errors, ['the draw threw']);
  });

  test('Keep: a draw that throws ends the decision, shows the notice and drains the queue', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_old', 'old')]);
    s.run(push('t_a', 'waiting'));
    advanceCollect(s, 250);
    assert.equal(s.questionOpen(), true);
    s.answer(false); // does not throw
    assert.equal(s.questionOpen(), false);
    assert.equal(s.run('storeDeciding'), false);
    assert.ok(s.events.includes('sealBroken'));
    assert.deepEqual(results(s), ['written']); // the waiting mutation ran on the kept list
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_old', 't_a']);
    assert.ok(advanceCollect(s, 0).length >= 1);
  });
});

describe('the flush of a draw that a drag deferred', () => {
  test('storeFlush does not throw when the draw it makes throws, and the draw is not asked again', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.dragging = true;
    tabWrites(s, [...L1, t('t_3', 'from B')]);
    assert.equal(draws(s), 0); // deferred
    s.sandbox.dragging = false;
    s.run('storeFlush()'); // does not throw
    assert.equal(draws(s), 1);
    s.run('storeFlush()');
    assert.equal(draws(s), 1);
    assert.deepEqual(advanceCollect(s, 0), ['the draw threw']);
  });
});

describe('the draw of the load\'s decision', () => {
  test('the marker, the reseal and the notice are written and the load\'s promise resolves although the draw throws', async () => {
    const s = loadStore({ local: sealedLocal(L1), state: { tasks: [], loaded: false } });
    s.run(`storeUI.render = () => { events.push('render'); throw new Error('the draw threw'); }`);
    oldTabWrites(s, [t('t_old', 'old')]);
    const info = s.run('storeLoadBegin()');
    assert.ok(info.pending);
    let settled = false;
    info.pending.then(() => { settled = true; });
    const errors = advanceCollect(s, 250);
    await info.pending;
    assert.equal(settled, true);
    assert.ok(s.events.includes('sealBroken'));
    assert.match(s.stored('hw.tasksSealBroken'), /^\d+$/);
    assert.equal(s.stored(SEAL), sealOf(s.stored()));
    assert.deepEqual(errors, ['the draw threw']);
  });
});
