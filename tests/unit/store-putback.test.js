// Unit tests of the Put back question and of what the load missed (v1.1.2, R2 to R5): the question is a dialog of the page, never
// a browser confirm(); while it is open nothing is written; the answer acts on a fresh read, taken in the button's click handler,
// and a list that another 1.1 tab wrote meanwhile is adopted, not overwritten; a question that waited for the item dialog or a
// drag is asked again unless a 1.1 tab resolved it; a write that arrived during the load is taken in when the load has finished;
// an error in the load's decision doesn't leave the load waiting. store.js runs in a vm context with fakes and a manual clock
// (tests/helpers/store-vm.js): `s.answer(true)` clicks "Put back", `s.answer(false)` clicks "Keep the other tab's list".

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadStore, sealedLocal, sealOf, t } from '../helpers/store-vm.js';

const L1 = [t('t_1', 'one'), t('t_2', 'two')];
const SEAL = 'hw.tasksSeal';
const MARKER = 'hw.tasksSealBroken';
/** A tab that holds L1 sealed; the question waits for a click (no answers are given at once). */
const tab = (extra = {}) => loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, ...extra });
/** An older tab replaces the list and leaves the seal as it was. */
const oldTabWrites = (s, list) => s.storage.map.set('hw.tasks', JSON.stringify(list));
/** A 1.1 tab writes a list: its seal first, then the list. */
const tabWrites = (s, list) => {
  const raw = JSON.stringify(list);
  s.storage.map.set(SEAL, sealOf(raw));
  s.storage.map.set('hw.tasks', raw);
  return raw;
};
const sets = (s) => s.log.filter((e) => e.op === 'set').map((e) => e.key);
/** Take a tab to the open question: the old tab wrote, the re-read declared the mismatch. */
function openQuestion(s, oldList = [t('t_old', 'from the old tab')]) {
  s.run('storeLoadBegin()');
  oldTabWrites(s, oldList);
  s.run('storeSync()');
  s.advance(250);
  assert.equal(s.questionOpen(), true);
  s.log.length = 0;
}

describe('a Put back write that fails (v1.1.3, R3)', () => {
  test('the commits it drops get a failed result marked `dropped` (no readRaw), so a done can tell them from its own failed write', () => {
    const s = tab();
    openQuestion(s);
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; }, done(r) { globalThis.got = r; } })`);
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.answer(true);
    const got = s.plain(s.run('globalThis.got'));
    assert.deepEqual(got, { status: 'failed', ctx: {}, dropped: true });
    assert.ok(s.events.includes('writeFailed')); // the one storage-full alert is Put back's
    assert.equal(s.questionOpen(), false);
  });

  test("a commit's own failed write is not dropped: its result has no `dropped`", () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; }, done(r) { globalThis.got = r; } })`);
    const got = s.plain(s.run('globalThis.got'));
    assert.equal(got.status, 'failed');
    assert.ok(!('dropped' in got));
  });
});

describe('the Put back question is a dialog of the page', () => {
  test('it opens through storeUI.putBackOpen with the exact words, after the tab shows the last sealed list, and no browser dialog is used', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_old', 'old')]);
    s.run('storeSync()');
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.equal(s.questions[0].message, 'Another tab running an older version just replaced your tasks. Put back the tasks shown here?');
    assert.deepEqual(s.questions[0].shown.map((x) => x.title), ['one', 'two']);
    assert.equal(s.confirms.length + s.alerts.length + s.prompts.length, 0);
    assert.equal(s.run('storeSettleLeft()'), 0);
  });

  test('nothing is written while it is open, however long it stays, and a mutation waits behind it', () => {
    const s = tab();
    openQuestion(s);
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; }, done(r) { (globalThis.results ||= []).push(r.status); } })`);
    s.advance(2000);
    s.advance(2000);
    assert.deepEqual(s.log, []);
    assert.equal(s.questionOpen(), true);
    assert.deepEqual(s.plain(s.run('globalThis.results || []')), []);
    assert.equal(s.questions.length, 1); // not asked again
  });

  test('Put back writes the last sealed list, seal first, then the list; the notice is shown; the waiting mutation runs on it', () => {
    const s = tab();
    openQuestion(s);
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; } })`);
    s.answer(true);
    assert.deepEqual(sets(s), ['hw.tasksSeal', 'hw.tasks', 'hw.tasksSeal', 'hw.tasks']); // the put back, then the mutation
    assert.equal(s.log[0].value, sealOf(JSON.stringify(L1)));
    assert.equal(s.log[1].value, JSON.stringify(L1));
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_n']);
    assert.equal(s.questionOpen(), false);
    assert.ok(s.events.includes('questionClosed'));
    assert.ok(s.events.includes('sealBroken'));
    assert.equal(s.stored(MARKER), null); // the live path writes no marker
  });

  test('Keep writes only the seal of the stored list (no hw.tasks write), adopts it, and shows the notice', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'from the old tab')]);
    s.answer(false);
    assert.deepEqual(s.log.map((e) => [e.op, e.key]), [['set', SEAL]]);
    assert.equal(s.stored(SEAL), sealOf(s.stored()));
    assert.deepEqual(s.titles(), ['from the old tab']);
    assert.ok(s.events.includes('sealBroken'));
    assert.equal(s.stored(MARKER), null);
  });

  test('a second click on a closed question does nothing', () => {
    const s = tab();
    openQuestion(s);
    s.answer(false);
    s.log.length = 0;
    s.answer(true);
    assert.deepEqual(s.log, []);
  });

  test('the answer finds the stored list unreadable: the unreadable rule, nothing is written, the queue is dropped', () => {
    const s = tab();
    openQuestion(s);
    s.run(`tasksCommit({ name: 'x', apply(list) { return list; }, done(r) { (globalThis.results ||= []).push(r.status); } })`);
    s.storage.map.set('hw.tasks', '{"not":"a list"}');
    s.answer(true);
    assert.deepEqual(s.log, []);
    assert.equal(s.state.unreadable, true);
    assert.deepEqual(s.plain(s.run('globalThis.results')), ['refused']);
    assert.equal(s.questionOpen(), false);
  });

  test('a failed Put back write alerts (the storage-full alert), drops the queue with a failed result, and ends the question', () => {
    const s = tab();
    s.run('storeUI.onWriteFailed = () => storeDialog("alert", "full")');
    openQuestion(s);
    s.run(`tasksCommit({ name: 'x', apply(list) { return list; }, done(r) { (globalThis.results ||= []).push(r.status); } })`);
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.answer(true);
    assert.deepEqual(s.alerts, ['full']);
    assert.deepEqual(s.plain(s.run('globalThis.results')), ['failed']);
    assert.equal(s.questionOpen(), false);
    assert.equal(s.run('storeDeciding'), false);
  });
});

describe('a list that a 1.1 tab wrote while the question was open', () => {
  for (const answer of [true, false]) {
    test(`${answer ? 'Put back' : 'Keep'}: the answer's fresh read finds it (no storage event reached the tab): it is adopted, nothing is written, no second question`, () => {
      const s = tab();
      openQuestion(s);
      const raw = tabWrites(s, [t('t_1', 'one'), t('t_2', 'two'), t('t_b', 'from tab B')]);
      s.log.length = 0;
      s.answer(answer);
      assert.deepEqual(s.log, []);
      assert.equal(s.stored(), raw);
      assert.deepEqual(s.titles(), ['one', 'two', 'from tab B']);
      assert.equal(s.run('storeLastSealed.raw'), raw);
      assert.equal(s.questions.length, 1);
      assert.equal(s.questionOpen(), false);
      assert.equal(s.events.includes('sealBroken'), false);
    });
  }

  test('a storage event closes the question with no answer: the list is adopted, nothing is written, and an answer never overrides it later', () => {
    const s = tab();
    openQuestion(s);
    const raw = tabWrites(s, [t('t_b', 'from tab B')]);
    s.log.length = 0;
    s.run('storeSync()');
    assert.equal(s.questionOpen(), false);
    assert.ok(s.events.includes('questionClosed'));
    assert.deepEqual(s.titles(), ['from tab B']);
    assert.deepEqual(s.log, []);
    s.answer(true); // a late click
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), raw);
  });

  test('the same seal event for the old string (the old tab\'s list) leaves the question open', () => {
    const s = tab();
    openQuestion(s);
    s.run('storeSync()');
    s.run('storeResync()');
    assert.equal(s.questionOpen(), true);
  });

  test('the old string resealed (by a load or by Keep) is not resolved: the question stays and still asks', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    s.storage.map.set(SEAL, sealOf(s.stored())); // same string, seal now matches
    s.run('storeSync()');
    assert.equal(s.questionOpen(), true);
    s.answer(true); // not resolved: Put back writes the last sealed list
    assert.equal(s.stored(), JSON.stringify(L1));
  });

  test('a list with a matching seal after hw.tasksSealBroken changed (a load resealed the old tab\'s list) is not resolved', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    tabWrites(s, [t('t_old', 'old'), t('t_x', 'x')]); // a different string with a matching seal ...
    s.storage.map.set(MARKER, '123'); // ... but the marker changed: a load resealed the old tab's list
    s.run('storeSync()');
    assert.equal(s.questionOpen(), true);
  });

  test('the marker as it was when the question was asked counts: an unchanged marker (present or absent) resolves', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    openQuestion(s);
    tabWrites(s, [t('t_b', 'b')]);
    s.run('storeSync()');
    assert.equal(s.questionOpen(), false);
  });
});

describe('a third tab load between the two answers (R2, loop 2)', () => {
  /** The load of a third tab: the marker, then the seal of the string it found; this tab hears the seal. */
  const thirdTabLoads = (s) => {
    s.storage.map.set(MARKER, '1700000000000');
    s.storage.map.set(SEAL, sealOf(s.stored()));
    s.run('storeSync()');
  };

  test('B answers Put back and edits after the load: the question closes with no answer, and a late click writes nothing', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    thirdTabLoads(s);
    assert.equal(s.questionOpen(), true); // the same string resealed
    const putBack = tabWrites(s, L1); // B's answer
    s.run('storeSync()');
    assert.equal(s.questionOpen(), false);
    const edited = tabWrites(s, [t('t_1', 'one from B'), t('t_2', 'two')]); // B's edit
    s.run('storeSync()');
    s.answer(true); // a late click
    assert.deepEqual(s.log.filter((e) => e.key === 'hw.tasks'), []); // this tab wrote nothing (the log holds only its own writes)
    assert.equal(putBack, JSON.stringify(L1));
    assert.equal(s.stored(), edited);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.equal(s.questions.length, 1);
  });

  test('the answer after the load finds the edit of B with a fresh read (no event reached the tab): adopted, nothing written', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    thirdTabLoads(s);
    const edited = tabWrites(s, [t('t_1', 'one from B'), t('t_2', 'two')]);
    s.log.length = 0;
    s.answer(true);
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), edited);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
  });

  test('A waits behind a dialog: the load is noted while it waits, and the answer and edit of B end the question', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    oldTabWrites(s, [t('t_old', 'old')]);
    s.run('storeSync()');
    s.advance(250);
    thirdTabLoads(s); // heard while deciding
    tabWrites(s, L1);
    s.run('storeSync()');
    const edited = tabWrites(s, [t('t_1', 'one from B'), t('t_2', 'two')]);
    s.run('storeSync()');
    s.sandbox.blocked = false;
    s.log.length = 0;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 0);
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), edited);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('a list resealed by a second load later is remembered too: the old tab wrote again, a load resealed it, and B still ends the question', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'first')]);
    thirdTabLoads(s);
    oldTabWrites(s, [t('t_old', 'second')]); // this one is a new mismatch: the seal doesn't match
    s.storage.map.set(MARKER, '1700000000001');
    s.storage.map.set(SEAL, sealOf(s.stored()));
    s.run('storeSync()');
    assert.equal(s.questionOpen(), true);
    tabWrites(s, [t('t_b', 'from tab B')]);
    s.run('storeSync()');
    assert.equal(s.questionOpen(), false);
  });
});

describe('a question that waited for the item dialog or a drag (R3)', () => {
  /** The old tab wrote while a dialog with unsaved input held the question back. */
  function waiting(oldList = [t('t_old', 'old')]) {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    oldTabWrites(s, oldList);
    s.run('storeSync()');
    s.advance(250);
    assert.equal(s.questions.length, 0);
    assert.equal(s.run('storeAsked !== null'), true);
    return s;
  }

  test('control: nothing else happened, the question is asked when the dialog closes', () => {
    const s = waiting();
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.equal(s.questionOpen(), true);
  });

  test('a third tab\'s load resealed the old tab\'s list meanwhile (the same string, a matching seal, a new marker): the question is still asked', () => {
    const s = waiting();
    s.storage.map.set(MARKER, '1700000000000');
    s.storage.map.set(SEAL, sealOf(s.stored()));
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.equal(s.questionOpen(), true);
    assert.deepEqual(s.titles(), ['one', 'two']); // the last sealed list stays the previous state
    s.answer(true);
    assert.equal(s.stored(), JSON.stringify(L1));
  });

  test('the old string resealed with an unchanged marker is also asked (Keep in another 1.0-era session, or a hand reseal)', () => {
    const s = waiting();
    s.storage.map.set(SEAL, sealOf(s.stored()));
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
  });

  test('a new write from the old tab while it waited: the question is about that string', () => {
    const s = waiting([t('t_old', 'first')]);
    oldTabWrites(s, [t('t_old', 'second')]);
    s.run('storeSync()'); // ignored while deciding
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.equal(s.run('storeAsked.raw'), JSON.stringify([t('t_old', 'second')]));
  });

  test('a list that a 1.1 tab wrote after answering resolves it: adopted with no question', () => {
    const s = waiting();
    const raw = tabWrites(s, [t('t_b', 'from tab B')]);
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 0);
    assert.equal(s.stored(), raw);
    assert.deepEqual(s.titles(), ['from tab B']);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('a mutation that waited is applied after the answer, to the list the answer left', () => {
    const s = waiting();
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; } })`);
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    s.answer(true);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_n']);
  });
});

describe('what the load missed (R4)', () => {
  test('a write that arrived before the load finished is taken in by storeResync, and nothing is written', () => {
    const s = loadStore({ local: sealedLocal(L1), state: { loaded: false } });
    s.run('storeLoadBegin()');
    s.run('storeSync()'); // a storage event during the load is dropped
    const raw = tabWrites(s, [t('t_1', 'one'), t('t_b', 'from tab B')]);
    s.run('storeSync()');
    assert.deepEqual(s.titles(), ['one', 'two']);
    s.log.length = 0;
    s.run('state.loaded = true');
    s.run('storeResync()');
    assert.deepEqual(s.titles(), ['one', 'from tab B']);
    assert.equal(s.run('storeLastSealed.raw'), raw);
    assert.deepEqual(s.log, []);
  });

  test('a stored list that is the one the tab holds does nothing (no read-driven write, no render)', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.log.length = 0;
    s.events.length = 0;
    s.run('storeResync()');
    assert.deepEqual(s.log, []);
    assert.deepEqual(s.events, []);
  });

  test('an old tab\'s write found by storeResync is the Put back question, not a silent overwrite', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_old', 'old')]);
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
  });

  test('then an old tab\'s write and Put back keep the other tab\'s task (the last sealed list was refreshed)', () => {
    const s = loadStore({ local: sealedLocal(L1), state: { loaded: false, tasks: L1.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    const raw = tabWrites(s, [t('t_1', 'one'), t('t_b', 'from tab B')]);
    s.run('state.loaded = true');
    s.run('storeResync()');
    oldTabWrites(s, [t('t_old', 'old')]);
    s.run('storeSync()');
    s.advance(250);
    s.answer(true);
    assert.equal(s.stored(), raw);
  });

  test('it does nothing before the load has finished, and while a decision runs', () => {
    const s = loadStore({ local: sealedLocal(L1), state: { loaded: false } });
    s.run('storeLoadBegin()');
    tabWrites(s, [t('t_b', 'b')]);
    s.run('storeResync()');
    assert.deepEqual(s.events, []);
    const d = tab();
    openQuestion(d);
    d.run('storeResync()'); // the question is open: only the resolved check runs
    assert.equal(d.questionOpen(), true);
  });

  test('a tab that loaded unreadable data and finds it still unreadable does nothing', () => {
    const s = loadStore({ local: { 'hw.tasks': 'garbage' }, state: { loaded: false } });
    s.run('storeLoadBegin()');
    s.run('state.loaded = true');
    s.events.length = 0;
    s.run('storeResync()');
    assert.deepEqual(s.events, []);
    assert.deepEqual(s.log, []);
  });
});

describe('an error in the load (R5)', () => {
  test('storeLoadBegin\'s promise resolves although the decision (or the render it makes) throws', async () => {
    const s = loadStore({ local: { 'hw.tasks': JSON.stringify(L1), [SEAL]: '1:00000000' }, state: { loaded: false } });
    const info = s.run('storeLoadBegin()');
    assert.ok(info.pending);
    s.run(`storeUI.render = () => { throw new Error('render failed'); }`);
    assert.throws(() => s.advance(250), /render failed/);
    let settled = false;
    info.pending.then(() => { settled = true; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, true);
  });
});

// ---------- B29 (v1.1.4): the rule classifies the `storage` events by their own key and newValue, not by when the tab looks ----------
// The old tab (classic 1.0) writes hw.tasks and no seal. Another 1.1 tab (B) writes its seal and then its list. A third tab (C) that
// loads finds the old tab's list, writes the marker and reseals that string. `s.other(writes, { deliver })` stands for those tabs:
// it records the events they cause and hands them to this tab (A) the way the page's listener does (tests/helpers/store-vm.js).

describe('B29: what a 1.1 tab wrote and what the old tab wrote (the sequences of the analysis)', () => {
  const X = [t('t_old', 'X from the old tab')];
  const Y = [t('t_old', 'Y from the old tab')];
  const L2 = [t('t_1', 'one from B'), t('t_2', 'two')];
  const raw = (list) => JSON.stringify(list);
  /** A 1.1 tab's write: its seal, then its list. */
  const pair = (list) => [[SEAL, sealOf(raw(list))], ['hw.tasks', raw(list)]];
  /** A third tab's load of the old tab's string: the marker, then the seal. */
  const loadOf = (list) => [[MARKER, '1700000000000'], [SEAL, sealOf(raw(list))]];
  /** A loaded holding L1, the old tab wrote `list` (its event handled), and the question is open. */
  function asks(s, list = X) {
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(list)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.log.length = 0;
  }

  test('C4: B answers and edits after C loaded, and A gets all the events late, in a batch: A\'s question closes, A writes nothing', () => {
    const s = tab();
    asks(s);
    s.other([...loadOf(X), ...pair(L1), ...pair(L2)], { deliver: 'hold' });
    assert.equal(s.questionOpen(), true); // nothing was handed over yet
    s.release();
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), raw(L2));
    assert.ok(s.events.includes('sealBroken'));
    assert.equal(s.questions.length, 1);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('C6: X, then C loads, then Y, then X again with a matching seal: the question about Y stays open, and Put back restores A\'s list with the waiting task', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true; // A's item dialog has unsaved input
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    s.other(loadOf(X), { deliver: 'each' });
    s.other([['hw.tasks', raw(Y)]], { deliver: 'each' });
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questionOpen(), true);
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' }); // its seal matches now (C's reseal)
    s.advance(500);
    assert.equal(s.questionOpen(), true);
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; } })`);
    s.log.length = 0;
    s.answer(true);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_n']);
    assert.equal(s.questions.length, 1);
  });

  test('C8: B keeps the old tab\'s newer string (a reseal of Y): A\'s question about X stays open, and Put back writes A\'s list', () => {
    const s = tab();
    asks(s);
    s.other([['hw.tasks', raw(Y)]], { deliver: 'each' }); // the old tab writes Y: still no seal
    assert.equal(s.questionOpen(), true);
    s.other([[SEAL, sealOf(raw(Y))]], { deliver: 'each' }); // B clicks Keep
    s.advance(500);
    assert.equal(s.questionOpen(), true);
    s.answer(true);
    assert.equal(s.stored(), raw(L1));
    assert.equal(s.stored(SEAL), sealOf(raw(L1)));
  });

  test('a 1.1 write during a decision: A asks about X with the list B wrote while the question waited, and Put back writes that list', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true; // the item dialog holds A's question back
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questions.length, 0);
    s.other(pair(L1), { deliver: 'each' }); // B's Put back
    s.other(pair(L2), { deliver: 'each' }); // B's rename
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' }); // the old tab writes X again (its seal doesn't match L2's)
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.questions[0].shown.map((x) => x.title), ['one from B', 'two']);
    s.log.length = 0;
    s.answer(true);
    assert.deepEqual(s.log.map((e) => [e.key, e.value]), [[SEAL, sealOf(raw(L2))], ['hw.tasks', raw(L2)]]);
    assert.equal(s.stored(), raw(L2));
  });
});
