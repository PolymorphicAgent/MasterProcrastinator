// Unit tests of the Put back question and of what the load missed (v1.1.2, R2 to R5): the question is a dialog of the page, never
// a browser confirm(); while it is open nothing is written; the answer acts on a fresh read, taken in the button's click handler,
// and a list that another 1.1 tab wrote meanwhile is adopted, not overwritten; a question that waited for the item dialog or a
// drag is asked again unless a 1.1 tab resolved it; a write that arrived during the load is taken in when the load has finished;
// an error in the load's decision doesn't leave the load waiting. store.js runs in a vm context with fakes and a manual clock
// (tests/helpers/store-vm.js): `s.answer(true)` clicks "Put back", `s.answer(false)` clicks "Keep the other tab's list".

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { loadStore, sealedLocal, sealOf, t } from '../helpers/store-vm.js';
import { classicPath } from '../helpers/paths.js';

const L1 = [t('t_1', 'one'), t('t_2', 'two')];
const SEAL = 'hw.tasksSeal';
const MARKER = 'hw.tasksSealBroken';
/** A tab that holds L1 sealed; the question waits for a click (no answers are given at once). */
const tab = (extra = {}) => loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, ...extra });
/** An older tab replaces the list and leaves the seal as it was (its `storage` event reaches the tab: v1.1.4 emits real events). */
const oldTabWrites = (s, list) => s.other([['hw.tasks', JSON.stringify(list)]]);
/** A 1.1 tab writes a list: its seal first, then the list; the tab gets both events after both writes (`deliver` says otherwise). */
const tabWrites = (s, list, options) => {
  const raw = JSON.stringify(list);
  s.other([[SEAL, sealOf(raw)], ['hw.tasks', raw]], options);
  return raw;
};
const sets = (s) => s.log.filter((e) => e.op === 'set').map((e) => e.key);
/** Take a tab to the open question: the old tab wrote, the re-read declared the mismatch. */
function openQuestion(s, oldList = [t('t_old', 'from the old tab')]) {
  s.run('storeLoadBegin()');
  oldTabWrites(s, oldList);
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

  // Changes on purpose in v1.1.4 (B33): Keep on a list whose seal doesn't match writes the marker first, then the seal (no hw.tasks write)
  test('Keep writes the marker and then the seal of the stored list (no hw.tasks write), adopts it, and shows the notice', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'from the old tab')]);
    s.answer(false);
    assert.deepEqual(s.log.map((e) => [e.op, e.key]), [['set', MARKER], ['set', SEAL]]);
    assert.equal(s.stored(SEAL), sealOf(s.stored()));
    assert.deepEqual(s.titles(), ['from the old tab']);
    assert.ok(s.events.includes('sealBroken'));
    assert.ok(Number.isFinite(Number(s.stored(MARKER)))); // the current time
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
      // a write that no event reached the tab (silent through the map): the answer's own fresh read finds it
      const list = [t('t_1', 'one'), t('t_2', 'two'), t('t_b', 'from tab B')];
      const raw = JSON.stringify(list);
      s.storage.map.set(SEAL, sealOf(raw));
      s.storage.map.set('hw.tasks', raw);
      s.log.length = 0;
      s.answer(answer);
      // Changes on purpose in v1.1.4 (B29): the fresh read matches nothing the tab received, so the answer is held 250 ms, and then
      // decided on the re-check's read: g1 (no load moved the marker) resolves it, with the seal-broken notice (a question that
      // closes without its own answer shows it)
      assert.equal(s.run('storeDeciding'), true);
      assert.equal(s.questionOpen(), false);
      s.advance(250);
      assert.deepEqual(s.log, []);
      assert.equal(s.stored(), raw);
      assert.deepEqual(s.titles(), ['one', 'two', 'from tab B']);
      assert.equal(s.run('storeLastSealed.raw'), raw);
      assert.equal(s.questions.length, 1);
      assert.equal(s.questionOpen(), false);
      assert.equal(s.run('storeDeciding'), false);
      assert.equal(s.events.includes('sealBroken'), true);
    });
  }

  test('a storage event closes the question with no answer: the list is adopted, nothing is written, and an answer never overrides it later', () => {
    const s = tab();
    openQuestion(s);
    s.log.length = 0;
    const raw = tabWrites(s, [t('t_b', 'from tab B')]); // the pair's two events reach the tab
    assert.equal(s.questionOpen(), false);
    assert.ok(s.events.includes('questionClosed'));
    assert.ok(s.events.includes('sealBroken')); // closed with no answer of this tab's
    assert.deepEqual(s.titles(), ['from tab B']);
    assert.deepEqual(s.log, []);
    s.answer(true); // a late click
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), raw);
  });

  test('the same seal event for the old string (the old tab\'s list) leaves the question open', () => {
    const s = tab();
    openQuestion(s);
    s.run('storeSync()'); // a look with no event
    s.run('storeResync()');
    assert.equal(s.questionOpen(), true);
  });

  test('the old string resealed (by a load or by Keep) is not resolved: the question stays and still asks', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    s.other([[SEAL, sealOf(s.stored())]]); // same string, seal now matches
    s.advance(500);
    assert.equal(s.questionOpen(), true);
    s.answer(true); // not resolved: Put back writes the last sealed list
    assert.equal(s.stored(), JSON.stringify(L1));
  });

  // Changes on purpose in v1.1.4 (B29): "a matching seal after hw.tasksSealBroken changed is not resolved" became these two. The marker no
  // longer decides when the events say what happened.
  test('the old tab writes S, then a load reseals it (the marker changes): the question about S stays; the old tab writes S again with the seal now matching: still asks', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    s.other([[MARKER, '123'], [SEAL, sealOf(s.stored())]], { deliver: 'each' }); // a load resealed the old tab's list
    s.other([['hw.tasks', JSON.stringify([t('t_old', 'old2')])]], { deliver: 'each' }); // the old tab writes again: another string, a mismatch
    s.other([['hw.tasks', JSON.stringify([t('t_old', 'old')])]], { deliver: 'each' }); // and S again: its seal matches (the load's reseal)
    s.advance(500);
    assert.equal(s.questionOpen(), true);
    s.answer(true);
    assert.equal(s.stored(), JSON.stringify(L1));
  });

  test('a 1.1 pair resolves the question whatever the marker did (a load in between, or none)', () => {
    for (const marker of [undefined, '99', 'moved']) {
      const s = tab({ local: marker === undefined ? sealedLocal(L1) : { ...sealedLocal(L1), [MARKER]: '99' } });
      openQuestion(s);
      if (marker === 'moved') s.other([[MARKER, '123']], { deliver: 'each' }); // the marker moves with no seal or list event
      tabWrites(s, [t('t_b', 'b')]);
      assert.equal(s.questionOpen(), false, `marker ${marker}`);
    }
  });

  // Changes on purpose in v1.1.4 (B29): "the marker as it was when the question was asked counts" is the g1 gap test. The tab missed the
  // events (a gap); the marker is as it was at its last look, so the string is a 1.1 commit; a moved marker is not that.
  test('a gap (no event reached the tab): a sealed string with the marker unchanged since the last look resolves after 250 ms (g1); a moved marker asks', () => {
    for (const moved of [false, true]) {
      const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
      openQuestion(s);
      if (moved) s.storage.map.set(MARKER, '100'); // a load the tab never heard about
      const raw = JSON.stringify([t('t_b', 'b')]);
      s.storage.map.set(SEAL, sealOf(raw)); // silent writes: a gap
      s.storage.map.set('hw.tasks', raw);
      s.run('storeResync()'); // the tab is shown again
      assert.equal(s.questionOpen(), true); // it waits for the events that may still come
      s.advance(250);
      assert.equal(s.questionOpen(), moved, `moved ${moved}`);
    }
  });
});

describe('a third tab load between the two answers (R2, loop 2)', () => {
  /** The load of a third tab: the marker, then the seal of the string it found; this tab hears the seal. */
  const thirdTabLoads = (s) => {
    s.other([[MARKER, '1700000000000'], [SEAL, sealOf(s.stored())]]);
  };

  test('B answers Put back and edits after the load: the question closes with no answer, and a late click writes nothing', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    thirdTabLoads(s);
    assert.equal(s.questionOpen(), true); // the same string resealed
    const putBack = tabWrites(s, L1); // B's answer
    assert.equal(s.questionOpen(), false);
    const edited = tabWrites(s, [t('t_1', 'one from B'), t('t_2', 'two')]); // B's edit
    s.answer(true); // a late click
    assert.deepEqual(s.log.filter((e) => e.key === 'hw.tasks'), []); // this tab wrote nothing (the log holds only its own writes)
    assert.equal(putBack, JSON.stringify(L1));
    assert.equal(s.stored(), edited);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.equal(s.questions.length, 1);
  });

  test('the answer after the load finds the edit of B with a fresh read (no event reached the tab): held 250 ms, then resolved by g1 (the tab heard the load), adopted, nothing written', () => {
    const s = tab();
    openQuestion(s, [t('t_old', 'old')]);
    thirdTabLoads(s); // heard: the seal event's check is a consistent look at the new marker
    const list = [t('t_1', 'one from B'), t('t_2', 'two')];
    const edited = JSON.stringify(list);
    s.storage.map.set(SEAL, sealOf(edited)); // B's edit, silent: no event reached the tab
    s.storage.map.set('hw.tasks', edited);
    s.log.length = 0;
    s.answer(true);
    s.advance(250);
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), edited);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.ok(s.events.includes('sealBroken'));
  });

  test('A waits behind a dialog: the load is noted while it waits, and the answer and edit of B end the question', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    oldTabWrites(s, [t('t_old', 'old')]);
    s.advance(250);
    thirdTabLoads(s); // heard while deciding
    tabWrites(s, L1);
    const edited = tabWrites(s, [t('t_1', 'one from B'), t('t_2', 'two')]);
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
    s.other([[MARKER, '1700000000001'], [SEAL, sealOf(s.stored())]]);
    assert.equal(s.questionOpen(), true);
    tabWrites(s, [t('t_b', 'from tab B')]);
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
    s.other([[MARKER, '1700000000000'], [SEAL, sealOf(s.stored())]]);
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
    s.other([[SEAL, sealOf(s.stored())]]);
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
  });

  test('a new write from the old tab while it waited: the question is about that string', () => {
    const s = waiting([t('t_old', 'first')]);
    oldTabWrites(s, [t('t_old', 'second')]); // only noted while the decision waits
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.equal(s.run('storeAsked.raw'), JSON.stringify([t('t_old', 'second')]));
  });

  test('a list that a 1.1 tab wrote after answering resolves it: adopted with no question (no event reached the tab: g1 after 250 ms)', () => {
    const s = waiting();
    const text = JSON.stringify([t('t_b', 'from tab B')]);
    const raw = text;
    s.storage.map.set(SEAL, sealOf(text)); // silent: the tab never heard it
    s.storage.map.set('hw.tasks', text);
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    s.advance(250);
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
    const raw = tabWrites(s, [t('t_1', 'one'), t('t_b', 'from tab B')]); // its events are noted, and storeSync does nothing before the load has finished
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
    s.storage.map.set('hw.tasks', JSON.stringify([t('t_old', 'old')])); // silent: no event reached the tab, only the look finds it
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

// ---------- v1.1.4, B29: the record, the marker and the rest of the analysis's sequences ----------

describe('B29: storeNoteEvent and what the tab records', () => {
  const raw = (list) => JSON.stringify(list);
  const L2 = [t('t_1', 'one from B'), t('t_2', 'two')];
  const X = [t('t_old', 'X from the old tab')];
  const Y = [t('t_old', 'Y from the old tab')];
  /** Record one event without looking at storage (storeNoteEvent alone). */
  function note(s, key, newValue) {
    s.sandbox.__e = key === null ? { key: null, oldValue: null, newValue: null } : { key, oldValue: null, newValue };
    s.run('storeNoteEvent(__e)');
  }
  const seen = (s) => s.plain(s.run('({ prevSeal: storeSeen.prevSeal, last: storeSeen.last, foreign: [...storeSeen.foreign], marker: storeSeen.marker === undefined ? "<undefined>" : storeSeen.marker, answered: storeSeen.answered })'));
  const loaded = () => { const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } }); s.run('storeLoadBegin()'); return s; };

  test('a 1.1 pair (a seal event, then the list whose seal it is) is "11"; the record then holds no seal', () => {
    const s = loaded();
    note(s, SEAL, sealOf(raw(L2)));
    assert.equal(seen(s).prevSeal, sealOf(raw(L2)));
    note(s, 'hw.tasks', raw(L2));
    assert.deepEqual(seen(s).last, { raw: raw(L2), verdict: '11' });
    assert.equal(seen(s).prevSeal, null);
    assert.deepEqual(seen(s).foreign, []);
  });

  test('a list event after a seal event that doesn\'t match it is "foreign", and its seal is kept (never the string)', () => {
    const s = loaded();
    note(s, SEAL, sealOf(raw(L2)));
    note(s, 'hw.tasks', raw(X));
    assert.deepEqual(seen(s).last, { raw: raw(X), verdict: 'foreign' });
    assert.deepEqual(seen(s).foreign, [sealOf(raw(X))]);
  });

  test('a list event for the tab\'s own list with no seal event before it is "same", and nothing is foreign', () => {
    const s = loaded();
    note(s, 'hw.tasks', raw(L1));
    assert.deepEqual(seen(s).last, { raw: raw(L1), verdict: 'same' });
    assert.deepEqual(seen(s).foreign, []);
  });

  test('a reseal, then the old tab writing another string, is "foreign", and the first string again is "foreign" (every list event clears the seal)', () => {
    const s = loaded();
    note(s, SEAL, sealOf(raw(X))); // a load resealed X
    note(s, 'hw.tasks', raw(Y)); // the old tab writes Y
    assert.equal(seen(s).last.verdict, 'foreign');
    note(s, 'hw.tasks', raw(X)); // and X again: no seal event in between
    assert.deepEqual(seen(s).last, { raw: raw(X), verdict: 'foreign' });
    assert.deepEqual(seen(s).foreign.sort(), [sealOf(raw(X)), sealOf(raw(Y))].sort());
  });

  test('a null list value is "unknown"; a null key resets the record and the marker (it equals no stored value)', () => {
    const s = loaded();
    note(s, 'hw.tasks', null);
    assert.deepEqual(seen(s).last, { raw: null, verdict: 'unknown' });
    note(s, SEAL, sealOf(raw(L2)));
    note(s, null);
    const r = seen(s);
    assert.deepEqual(r.last, { raw: null, verdict: 'unknown' });
    assert.equal(r.prevSeal, null);
    assert.equal(r.marker, '<undefined>');
  });

  test('before the load has a list (storeLastSealed is null) an event is "11" or "unknown", never "same" or "foreign", and nothing joins foreign', () => {
    const s = tab();
    note(s, 'hw.tasks', raw(X));
    assert.deepEqual(seen(s).last, { raw: raw(X), verdict: 'unknown' });
    note(s, SEAL, sealOf(raw(L2)));
    note(s, 'hw.tasks', raw(L2));
    assert.deepEqual(seen(s).last, { raw: raw(L2), verdict: '11' });
    assert.deepEqual(seen(s).foreign, []);
  });

  test('the tab\'s own writes are "11" (a commit, Put back), a seal-only write clears the seal and nothing else', () => {
    const s = loaded();
    s.run(`tasksCommit({ name: 'x', apply(list) { list.push({ id: 't_n', title: 'new' }); return list; } })`);
    const own = s.stored();
    assert.deepEqual(seen(s).last, { raw: own, verdict: '11' });
    note(s, SEAL, sealOf(raw(L2)));
    s.run(`storeWriteSealOnly(${JSON.stringify(own)})`);
    assert.equal(seen(s).prevSeal, null);
    assert.deepEqual(seen(s).last, { raw: own, verdict: '11' });
  });

  test('a "11" while a decision runs sets `answered`, and storeFinishDecision clears it', () => {
    const s = loaded();
    note(s, SEAL, sealOf(raw(L2)));
    note(s, 'hw.tasks', raw(L2));
    assert.equal(seen(s).answered, null); // no decision runs
    s.run('storeStartDecision()');
    note(s, SEAL, sealOf(raw(L2)));
    note(s, 'hw.tasks', raw(L2));
    assert.equal(seen(s).answered, raw(L2));
    s.run('storeFinishDecision()');
    assert.equal(seen(s).answered, null);
  });

  test('foreign keeps the newest 100 by last sight: a seal seen again outlives older ones', () => {
    const s = loaded();
    const strings = Array.from({ length: 102 }, (_, i) => raw([t('t_f' + i, 'f' + i)]));
    for (let i = 0; i < 100; i++) note(s, 'hw.tasks', strings[i]);
    assert.equal(seen(s).foreign.length, 100);
    note(s, 'hw.tasks', strings[0]); // seen again: it moves to the newest end
    note(s, 'hw.tasks', strings[100]);
    note(s, 'hw.tasks', strings[101]);
    const f = seen(s).foreign;
    assert.equal(f.length, 100);
    assert.ok(f.includes(sealOf(strings[0])));
    assert.ok(!f.includes(sealOf(strings[1])));
    assert.ok(!f.includes(sealOf(strings[2])));
    assert.ok(f.includes(sealOf(strings[101])));
  });
});

describe('B29: the marker is taken at the load and in a consistent look, and nowhere else', () => {
  const raw = (list) => JSON.stringify(list);
  const L2 = [t('t_1', 'one from B'), t('t_2', 'two')];
  const X = [t('t_old', 'X from the old tab')];
  const marker = (s) => s.run('storeSeen.marker === undefined ? "<undefined>" : storeSeen.marker');
  const loaded = () => { const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } }); s.run('storeLoadBegin()'); return s; };

  test('the load takes it (storeLoadBegin), and a load that writes the marker takes the new one at the end of storeLoadDecide', () => {
    const s = loaded();
    assert.equal(marker(s), '99');
    const s2 = loadStore({ local: { 'hw.tasks': raw(X), [SEAL]: sealOf(raw(L1)) }, state: { tasks: X.map((x) => ({ ...x })) } });
    s2.run('storeLoadBegin()');
    assert.equal(marker(s2), null);
    s2.advance(250);
    assert.equal(s2.stored(MARKER) !== null, true);
    assert.equal(marker(s2), s2.stored(MARKER)); // no event for its own write: it reads the marker again
  });

  test('an adoption of a sealed list is a consistent look; a look at a mismatched seal, and a marker event, leave it', () => {
    const s = loaded();
    s.storage.map.set(MARKER, '100');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' }); // the old tab: the seal mismatches, a decision starts
    assert.equal(marker(s), '99'); // a read of a mismatched seal never takes it
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    assert.equal(marker(s), '99');
    s.other([[MARKER, '101']], { deliver: 'each' }); // a marker event reaches nobody
    assert.equal(marker(s), '99');
    s.other([[SEAL, sealOf(raw(L2))], ['hw.tasks', raw(L2)]], { deliver: 'each' }); // a 1.1 pair: the question closes with a consistent look
    assert.equal(s.questionOpen(), false);
    assert.equal(marker(s), '101');
  });

  test('the gap steps compare with it and don\'t take it; the adoption that follows g2 does (a later gap with no load resolves by g1)', () => {
    const s = loaded();
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    const stamped = [t('t_1', 'one', { updatedAt: s.run('storeAsked.at') + 1 }), t('t_2', 'two')];
    s.storage.map.set(MARKER, '100'); // an unheard load
    s.storage.map.set(SEAL, sealOf(raw(stamped)));
    s.storage.map.set('hw.tasks', raw(stamped)); // an unheard 1.1 edit that stamps
    s.run('storeResync()');
    assert.equal(marker(s), '99'); // waiting: nothing taken yet
    s.advance(250); // g2 resolves, and the adoption is a consistent look
    assert.equal(s.questionOpen(), false);
    assert.equal(marker(s), '100');
    // a later question, then a gap with no load: g1 resolves
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    const L3 = [t('t_1', 'one again'), t('t_2', 'two')];
    s.storage.map.set(SEAL, sealOf(raw(L3)));
    s.storage.map.set('hw.tasks', raw(L3));
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['one again', 'two']);
  });

  test('while a question waits behind the item dialog, a look takes it for the question\'s own string and leaves it for an unseen one', () => {
    const s = loaded();
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questions.length, 0);
    // a load reseals an unseen string Z (the old tab wrote it and the event was lost): the marker stays
    const Z = [t('t_old', 'Z')];
    s.storage.map.set('hw.tasks', raw(Z));
    s.storage.map.set(MARKER, '100');
    s.other([[SEAL, sealOf(raw(Z))]], { deliver: 'each' });
    assert.equal(marker(s), '99');
    // the question's own string, resealed by a heard load: taken
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.storage.map.set(MARKER, '101');
    s.other([[SEAL, sealOf(raw(X))]], { deliver: 'each' });
    assert.equal(marker(s), '101');
  });

  test('a null key sets it to undefined, and a later consistent look takes the stored one again', () => {
    const s = loaded();
    s.other([['clear']], { deliver: 'each' });
    assert.equal(marker(s), '<undefined>');
    s.storage.map.set('hw.tasks', raw(L1));
    s.storage.map.set(SEAL, sealOf(raw(L1)));
    s.run('storeResync()');
    s.other([[SEAL, sealOf(raw(L2))], ['hw.tasks', raw(L2)]], { deliver: 'each' });
    assert.equal(marker(s), null);
  });
});

describe('B29: a re-ask keeps what the tab knows', () => {
  const raw = (list) => JSON.stringify(list);
  const X = [t('t_old', 'X from the old tab')];
  const Y = [t('t_old', 'Y from the old tab')];

  test('storeAsked.at and storeSeen.foreign survive the question being asked again about another string', () => {
    let clock = 5000;
    class FakeDate extends Date { static now() { return clock; } }
    const s = tab({ globals: { Date: FakeDate } });
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true; // the item dialog: the question waits
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.run('storeAsked.raw'), raw(X));
    assert.equal(s.run('storeAsked.at'), 5000);
    clock = 9000;
    s.other([['hw.tasks', raw(Y)]], { deliver: 'each' }); // another string while it waits
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.equal(s.run('storeAsked.raw'), raw(Y));
    assert.equal(s.run('storeAsked.at'), 5000); // kept
    assert.deepEqual(s.plain(s.run('[...storeSeen.foreign]')).sort(), [sealOf(raw(X)), sealOf(raw(Y))].sort());
  });
});

describe('B29: more sequences of the analysis', () => {
  const X = [t('t_old', 'X from the old tab')];
  const Y = [t('t_old', 'Y from the old tab')];
  const Z = [t('t_old', 'Z from the old tab')];
  const L2 = [t('t_1', 'one from B'), t('t_2', 'two')];
  const L3 = [t('t_1', 'one from B, again'), t('t_2', 'two')];
  const raw = (list) => JSON.stringify(list);
  const pair = (list) => [[SEAL, sealOf(raw(list))], ['hw.tasks', raw(list)]];
  const loadOf = (list, at = '1700000000000') => [[MARKER, at], [SEAL, sealOf(raw(list))]];
  /** A silent write: the tab hears nothing (a gap). */
  const silently = (s, writes) => { for (const [k, v] of writes) { if (v === null) s.storage.map.delete(k); else s.storage.map.set(k, v); } };
  /** A loaded holding L1, the old tab wrote `list` (its event handled), and the question is open. */
  function asks(s, list = X) {
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(list)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.log.length = 0;
  }
  const keys = (s) => s.log.map((e) => e.key);

  test('a received 1.1 pair closes the question at once, with no wait and no timer (step 5); only a string that matches nothing received waits', () => {
    const s = tab();
    asks(s);
    s.other(pair(L2), { deliver: 'each' });
    assert.equal(s.questionOpen(), false); // no s.advance(): the events said it
    assert.equal(s.pendingTimers(), 0);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    const t2 = tab();
    asks(t2);
    silently(t2, pair(L2)); // nothing received
    t2.run('storeResync()');
    assert.equal(t2.questionOpen(), true);
    assert.equal(t2.pendingTimers(), 1); // the re-check
  });

  test('C7: as C6, with the tab missing the last X event and then shown again: the question stays, and Put back restores the tab\'s list', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    s.other(loadOf(X), { deliver: 'each' });
    s.other([['hw.tasks', raw(Y)]], { deliver: 'each' });
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questionOpen(), true);
    silently(s, [['hw.tasks', raw(X)]]); // the event is missed
    s.run('storeResync()'); // the tab is shown again
    s.advance(500);
    assert.equal(s.questionOpen(), true);
    s.log.length = 0;
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
  });

  test('C8 with Keep\'s marker: A and B ask about X; the old tab writes Y; B clicks Keep (the marker, then Y\'s seal): A\'s question stays and Put back writes A\'s list', () => {
    const s = tab();
    asks(s);
    s.other([['hw.tasks', raw(Y)]], { deliver: 'each' });
    s.other([[MARKER, '1700000000000'], [SEAL, sealOf(raw(Y))]], { deliver: 'each' }); // B's Keep
    s.advance(500);
    assert.equal(s.questionOpen(), true);
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
  });

  test('C9: a third tab loads and renames: A\'s question closes with no answer, nothing is written and the notice shows (events in time, batched, and dropped with a stamping edit)', () => {
    const renamed = [t('t_1', 'one from C', { updatedAt: 0 }), t('t_2', 'two')];
    for (const mode of ['each', 'hold', 'dropped']) {
      const s = tab();
      asks(s);
      const writes = [...loadOf(X), ...pair(renamed)];
      if (mode === 'dropped') {
        const at = s.run('storeAsked.at');
        renamed[0].updatedAt = at + 1;
        silently(s, writes.map(([k, v]) => [k, k === 'hw.tasks' ? raw(renamed) : k === SEAL ? sealOf(raw(renamed)) : v]));
        s.run('storeResync()');
      } else {
        s.other(writes, { deliver: mode });
        if (mode === 'hold') { assert.equal(s.questionOpen(), true); s.release(); }
      }
      s.advance(250);
      assert.equal(s.questionOpen(), false, mode);
      assert.deepEqual(s.log, [], mode);
      assert.ok(s.events.includes('sealBroken'), mode);
      assert.equal(s.titles()[0], 'one from C', mode);
      assert.equal(s.run('storeDeciding'), false, mode);
    }
  });

  test('C12: A asks; the old tab writes Z and a load reseals it; A clicks Put back with those events on their way: the answer is held 250 ms, and Put back writes A\'s list', () => {
    const s = tab();
    asks(s);
    s.other([['hw.tasks', raw(Z)], ...loadOf(Z)], { deliver: 'hold' });
    s.answer(true);
    assert.equal(s.questionOpen(), false);
    assert.equal(s.run('storeDeciding'), true); // held
    assert.deepEqual(s.log, []);
    s.release(); // the events arrive within the 250 ms: they say the old tab wrote Z
    assert.deepEqual(s.log, []);
    s.advance(250);
    assert.deepEqual(s.log.map((e) => [e.key, e.value]), [[SEAL, sealOf(raw(L1))], ['hw.tasks', raw(L1)]]);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('C5 (g1, g2, g3): a gap in which a third tab\'s load is not heard either', () => {
    // g1: the marker is unchanged since the tab\'s last look: a 1.1 commit
    let s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    silently(s, [[SEAL, sealOf(raw(L2))], ['hw.tasks', raw(L2)]]);
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    // g2: the marker moved, a stamp is newer than the question
    s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    const stamped = [t('t_1', 'renamed', { updatedAt: s.run('storeAsked.at') + 1 }), t('t_2', 'two')];
    silently(s, [[MARKER, '100'], [SEAL, sealOf(raw(stamped))], ['hw.tasks', raw(stamped)]]);
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['renamed', 'two']);
    // a stamp that is not newer than the question is not g2
    s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    const old = [t('t_1', 'renamed', { updatedAt: s.run('storeAsked.at') }), t('t_2', 'two')];
    silently(s, [[MARKER, '100'], [SEAL, sealOf(raw(old))], ['hw.tasks', raw(old)]]);
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    // g3: the marker moved and nothing stamps (a delete): ask, and Put back writes this tab's list (the residual)
    s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    const deleted = [t('t_2', 'two')];
    silently(s, [[MARKER, '100'], [SEAL, sealOf(raw(deleted))], ['hw.tasks', raw(deleted)]]);
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
  });

  test('the third case: a reseal inside the first 250 ms (the old tab\'s X, then a load\'s marker and seal): the tab asks, and Put back writes its list', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' }); // the decision starts
    s.other(loadOf(X), { deliver: 'each' }); // within its 250 ms
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    assert.deepEqual(s.titles(), ['one', 'two']);
    s.log.length = 0;
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
  });

  test('the third case\'s false positives: no question, the list is adopted', () => {
    // a first 1.1 load with no seal, then a 1.1 tab reorders and reorders back, each seal event read before its list
    let s = loadStore({ local: { 'hw.tasks': raw(L1) }, state: { tasks: L1.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    s.other(pair(L2), { deliver: 'each' });
    s.advance(250);
    s.other(pair(L1), { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questions.length, 0);
    assert.equal(s.run('storeDeciding'), false);
    // a 1.1 tab's two writes inside one decision, then the first string again as a pair
    s = tab();
    s.run('storeLoadBegin()');
    s.other(pair(L2), { deliver: 'each' });
    s.other(pair(L3), { deliver: 'each' });
    s.other(pair(L2), { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questions.length, 0);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    // after Keep of the old tab's string, a 1.1 tab changes it and changes it back
    s = tab();
    asks(s);
    s.answer(false);
    s.advance(250);
    assert.equal(s.run('storeDeciding'), false);
    s.other(pair(Y), { deliver: 'each' });
    s.advance(250);
    s.other(pair(X), { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.titles(), ['X from the old tab']);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('the third case through storeSync: the old tab writes X and a load reseals it, then the events are handed over together: A asks, and a queued commit waits', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)], ...loadOf(X)], { deliver: 'hold' });
    s.release();
    s.run(`tasksCommit({ name: 'q', apply(list) { list.push({ id: 't_q', title: 'queued' }); return list; } })`);
    assert.equal(s.run('storeQueue.length'), 1);
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    assert.equal(s.run('storeQueue.length'), 1);
    s.answer(true);
    s.advance(250);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_q']);
  });

  test('the same while state.loaded is false (a load that moves inline data): the events are noted, and storeResync at the load\'s end makes A ask', () => {
    const s = tab({ state: { loaded: false } });
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)], ...loadOf(X)], { deliver: 'after' }); // storeSync returns: not loaded
    assert.equal(s.run('storeDeciding'), false);
    s.run('state.loaded = true; storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
  });

  test('its false positive: after A\'s Put back of L over X, a 1.1 tab writes X again as a pair, handed over after both writes: no question, A adopts X', () => {
    const s = tab();
    asks(s);
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
    s.other(pair(X), { deliver: 'after' });
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.titles(), ['X from the old tab']);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('a 1.1 write during a held Put back: the answer is held, B\'s pairs and the old tab\'s X follow, nothing is written, and the question is asked again over B\'s list', () => {
    const s = tab();
    asks(s);
    const at = s.run('storeAsked.at');
    s.other([['hw.tasks', raw(Z)], ...loadOf(Z)], { deliver: 'hold' });
    s.answer(true); // the fresh read Z is sealed and matches nothing received
    assert.equal(s.run('storeDeciding'), true);
    s.other([...pair(L1), ...pair(L2), ['hw.tasks', raw(X)]], { deliver: 'hold' });
    s.release();
    s.advance(250);
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), raw(X));
    assert.equal(s.stored(SEAL), sealOf(raw(L2)));
    assert.equal(s.questionOpen(), true);
    assert.equal(s.questions.length, 2);
    assert.deepEqual(s.questions[1].shown.map((x) => x.title), ['one from B', 'two']);
    assert.equal(s.run('storeAsked.raw'), raw(X));
    assert.equal(s.run('storeAsked.at'), at);
    assert.equal(s.run('storeSeen.answered'), null);
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L2));
  });

  test('the same while the question is open (the events handed over after all the writes): it stays open, now over B\'s list, and Put back writes it', () => {
    const s = tab();
    asks(s);
    s.other([...pair(L1), ...pair(L2), ['hw.tasks', raw(X)]], { deliver: 'hold' });
    s.release();
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    s.log.length = 0;
    s.answer(true);
    s.advance(250);
    assert.deepEqual(s.log.map((e) => [e.key, e.value]), [[SEAL, sealOf(raw(L2))], ['hw.tasks', raw(L2)]]);
  });

  test('B\'s Put back of a list A holds in `answered` is "same": A asks nothing when its dialog closes, foreign lacks it, and a later gap resolves by g1', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    s.other(loadOf(X, '100'), { deliver: 'each' }); // C loads
    s.other(pair(L1), { deliver: 'each' }); // B's Put back
    s.other(pair(L2), { deliver: 'each' }); // B's rename (L')
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' }); // the old tab writes X
    s.other([['hw.tasks', raw(L2)]], { deliver: 'each' }); // B's new question answered with Put back: the seal is unchanged, one list event
    assert.deepEqual(s.plain(s.run('storeSeen.last')), { raw: raw(L2), verdict: 'same' });
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 0);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.ok(!s.plain(s.run('[...storeSeen.foreign]')).includes(sealOf(raw(L2))));
    // a later question, then a gap with no load
    s.other([['hw.tasks', raw(Y)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    silently(s, pair(L3));
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['one from B, again', 'two']);
  });

  test('a look while the question waits (C16): a heard load takes the marker, the tab then misses B\'s answer and edit, and the flush resolves by g1', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    s.other(loadOf(X, '100'), { deliver: 'each' }); // C loads and is heard
    silently(s, [...pair(L1), ...pair(L2)]); // B answers Put back and reorders: unheard
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 0);
    s.advance(250);
    assert.equal(s.questions.length, 0);
    assert.equal(s.run('storeDeciding'), false);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.deepEqual(s.log, []);
    assert.ok(s.events.includes('sealBroken'));
  });

  test('an answer ahead of its events: nothing is written, and the question is asked again showing B\'s renamed list', () => {
    const s = tab();
    asks(s);
    const X2 = [t('t_old', 'X2')];
    // B answers Put back and renames, and the old tab writes X2, all before A receives an event
    s.other([...pair(L1), ...pair(L2), ['hw.tasks', raw(X2)]], { deliver: 'hold' });
    s.answer(true); // the fresh read X2 matches nothing A received: held
    assert.equal(s.run('storeDeciding'), true);
    s.release(); // the events arrive within 250 ms
    s.advance(250);
    assert.deepEqual(s.log, []);
    assert.equal(s.stored(), raw(X2));
    assert.equal(s.questionOpen(), true);
    assert.equal(s.questions.length, 2);
    assert.deepEqual(s.questions[1].shown.map((x) => x.title), ['one from B', 'two']);
  });

  test('two gaps: a look at the question\'s own string under another string\'s seal leaves the marker, so the old tab\'s Y again asks (g3), and Put back writes this tab\'s list', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    silently(s, [['hw.tasks', raw(Y)], [MARKER, '100'], [SEAL, sealOf(raw(Y))]]); // Y written, a load unheard
    silently(s, [['hw.tasks', raw(X)]]); // the old tab writes X again: X under Y's seal
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    silently(s, [['hw.tasks', raw(Y)]]); // Y again, whose seal now matches
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
  });

  test('g1 after the tab\'s own load: it writes the marker and reseals, a later 1.0 write makes it ask, and a gap then resolves by g1', () => {
    const s = loadStore({ local: { 'hw.tasks': raw(Z), [SEAL]: sealOf(raw(L1)) }, state: { tasks: Z.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    s.advance(250); // the load's decision: the marker, then the reseal
    assert.ok(s.stored(MARKER));
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    silently(s, [...pair(L1), ...pair(L2)]); // B answers Put back and reorders: no stamp
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
  });

  test('a question waiting behind the item dialog, another tab\'s clear(), the dialog closes: the question is asked again, foreign is unchanged, and an answer ends the decision', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    const foreign = s.plain(s.run('[...storeSeen.foreign]'));
    s.other([['clear']], { deliver: 'each' });
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    s.advance(0);
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.plain(s.run('[...storeSeen.foreign]')), foreign);
    s.run(`tasksCommit({ name: 'q', apply(list) { list.push({ id: 't_q', title: 'queued' }); return list; } })`);
    s.answer(true);
    s.advance(250);
    assert.equal(s.run('storeDeciding'), false);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_q']);
  });
});

describe('B29: the timers, the held answer and the errors', () => {
  const X = [t('t_old', 'X from the old tab')];
  const L2 = [t('t_1', 'one from B'), t('t_2', 'two')];
  const L3 = [t('t_1', 'one from B, again'), t('t_2', 'two')];
  const raw = (list) => JSON.stringify(list);
  const pair = (list) => [[SEAL, sealOf(raw(list))], ['hw.tasks', raw(list)]];
  const silently = (s, writes) => { for (const [k, v] of writes) s.storage.map.set(k, v); };
  function asks(s, list = X) {
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(list)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.log.length = 0;
  }
  const noticeEvents = (s) => s.events.filter((e) => e === 'sealBroken').length;

  test('a check that asks drops the pending re-check: a stale callback does nothing', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    silently(s, pair(L2)); // sealed and unreceived: a gap
    s.run('storeResync()'); // 'wait': the re-check is armed
    silently(s, [['hw.tasks', raw(X)]]); // the old tab's string again
    s.other([[SEAL, sealOf(raw(X))]], { deliver: 'each' }); // an event: the check asks, and drops the pending re-check
    silently(s, pair(L3)); // sealed, unreceived, marker unchanged: g1 would resolve it if the stale re-check ran
    s.advance(250);
    assert.equal(s.questionOpen(), true);
  });

  test('the held answer: storeDeciding stays true, the queue waits, a second click does nothing, storeResync does not end it, and it acts once', () => {
    const s = tab();
    asks(s);
    silently(s, pair(L2)); // unreceived
    s.answer(false);
    assert.equal(s.run('storeDeciding'), true);
    s.run(`tasksCommit({ name: 'q', apply(list) { list.push({ id: 't_q', title: 'queued' }); return list; } })`);
    assert.equal(s.run('storeQueue.length'), 1);
    s.answer(false); // a second click: the question is closed
    s.run('storeResync()');
    assert.equal(s.run('storeDeciding'), true);
    assert.equal(noticeEvents(s), 0);
    s.advance(250);
    assert.equal(noticeEvents(s), 1);
    assert.equal(s.run('storeDeciding'), false);
    s.advance(1000);
    assert.equal(noticeEvents(s), 1);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_q']);
  });

  test('a held Keep on a sealed string that the re-check finds resolved writes nothing; the notice shows', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    silently(s, pair(L2));
    s.answer(false);
    s.advance(250);
    assert.deepEqual(s.log, []); // g1: a 1.1 commit
    assert.equal(noticeEvents(s), 1);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
  });

  test('a question that resolves at the flush shows the seal-broken notice; the branch without a question never does', () => {
    let s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    s.other([...pair(L2)], { deliver: 'each' });
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questionOpen(), false);
    assert.equal(noticeEvents(s), 1);
    s = tab();
    s.run('storeLoadBegin()');
    s.other(pair(L2), { deliver: 'each' });
    s.advance(250);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.equal(noticeEvents(s), 0);
  });

  test('an error in storeDecide (from its timer) still ends the decision, writes nothing and is reported from a timer', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.run('storeUI.putBackOpen = () => { throw new Error("the dialog failed"); }');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    assert.throws(() => s.advance(250), /the dialog failed/);
    assert.equal(s.run('storeDeciding'), false);
    assert.equal(s.run('storeQuestionOpen'), false);
    assert.deepEqual(s.log, []);
  });

  test('an error in storeDecide from storeFlush, and in a re-check\'s callback, ends the decision too', () => {
    let s = tab();
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    s.run('storeUI.putBackOpen = () => { throw new Error("flush failed"); }');
    s.sandbox.blocked = false;
    assert.throws(() => { s.run('storeFlush()'); s.advance(0); }, /flush failed/);
    assert.equal(s.run('storeDeciding'), false);
    // a re-check: the read parses, then the notice throws
    s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    asks(s);
    silently(s, pair(L2));
    s.run('storeResync()'); // 'wait'
    s.run('storeUI.onSealBroken = () => { throw new Error("notice failed"); }');
    assert.throws(() => s.advance(250), /notice failed/);
    assert.equal(s.run('storeDeciding'), false);
    assert.equal(s.run('storeQuestionOpen'), false);
    assert.equal(s.events.filter((e) => e === 'questionClosed').length >= 1, true);
    assert.deepEqual(s.log, []);
  });

  test('the notice throwing once: a storage event that resolves a held answer, one that resolves the open question, and Keep at the click each end the decision cleanly', () => {
    for (const how of ['held', 'open', 'keep']) {
      const s = tab();
      asks(s);
      s.run('storeUI.onSealBroken = () => { throw new Error("notice failed"); }');
      if (how === 'held') {
        s.other(pair(L2), { deliver: 'hold' }); // its events are on their way
        s.answer(true); // held
        assert.equal(s.run('storeDeciding'), true);
        assert.throws(() => { s.release(); s.advance(0); }, /notice failed/, how);
      } else if (how === 'open') {
        assert.throws(() => { s.other(pair(L2), { deliver: 'each' }); s.advance(0); }, /notice failed/, how);
      } else {
        assert.throws(() => { s.answer(false); s.advance(0); }, /notice failed/, how);
        assert.ok(s.log.some((e) => e.key === MARKER) && s.log.some((e) => e.key === SEAL), how);
      }
      assert.equal(s.run('storeDeciding'), false, how);
      assert.equal(s.run('storeQuestionOpen'), false, how);
      assert.equal(s.run('storeQueue.length'), 0, how);
    }
  });
});

// ---------- v1.1.4, B33: Keep writes the marker, and a marker that can't be stored holds this page's processor ----------

describe('B33: the marker helper and the hold', () => {
  const X = [t('t_old', 'X from the old tab')];
  const raw = (list) => JSON.stringify(list);
  const DAY = 24 * 60 * 60 * 1000;
  function asks(s, list = X) {
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(list)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.log.length = 0;
  }
  const loadOf = (s) => loadStore({ local: { 'hw.tasks': raw(X), [SEAL]: sealOf(raw(L1)) }, state: { tasks: X.map((x) => ({ ...x })) }, ...s });

  test('Keep on a list whose seal doesn\'t match writes the marker (the current time), then the seal, and nothing else', () => {
    const s = tab();
    asks(s);
    s.answer(false);
    assert.deepEqual(s.log.map((e) => e.key), [MARKER, SEAL]);
    assert.ok(Number(s.stored(MARKER)) > 1700000000000);
    assert.equal(s.stored(SEAL), sealOf(raw(X)));
    assert.equal(s.stored(), raw(X));
  });

  test('Keep on a list whose seal matches writes nothing (a load resealed it first); Put back writes no marker', () => {
    let s = tab();
    asks(s);
    s.other([[MARKER, '1700000000000'], [SEAL, sealOf(raw(X))]], { deliver: 'each' });
    s.answer(false);
    assert.deepEqual(s.log, []);
    s = tab();
    asks(s);
    s.answer(true);
    assert.deepEqual(s.log.map((e) => e.key), [SEAL, 'hw.tasks']);
  });

  test('the load and Keep write the marker through one helper, and nothing else writes it', () => {
    const src = fs.readFileSync(classicPath('js', 'store.js'), 'utf8');
    assert.equal((src.match(/setItem\(TASKS_SEAL_BROKEN_KEY/g) || []).length, 1);
    assert.equal((src.match(/storeWriteMarker\(\)/g) || []).length, 3); // the helper's own definition, the load and Keep
    const s = loadOf();
    s.run('storeLoadBegin()');
    s.advance(250);
    assert.deepEqual(s.log.map((e) => e.key), [MARKER, SEAL]); // the load: the marker first, then the reseal
  });

  test('with the marker\'s setItem throwing, the load and Keep still reseal, and the hold says no until 24 h have passed on performance.now()', () => {
    for (const how of ['load', 'keep']) {
      let clock = 1_700_000_000_000;
      class FakeDate extends Date { static now() { return clock; } }
      const s = how === 'load' ? loadOf({ globals: { Date: FakeDate } }) : tab({ globals: { Date: FakeDate } });
      s.storage.failSetItem((key) => key === MARKER);
      assert.equal(s.run('storeMarkerHold()'), false);
      if (how === 'load') {
        s.run('storeLoadBegin()');
        s.advance(250);
        assert.equal(s.stored(SEAL), sealOf(raw(X)), how);
      } else {
        asks(s);
        s.answer(false);
        assert.equal(s.stored(SEAL), sealOf(raw(X)), how);
      }
      assert.equal(s.stored(MARKER), null, how);
      assert.ok(s.log.some((e) => e.key === MARKER && e.failed), how);
      assert.equal(s.run('storeMarkerHold()'), true, how);
      clock -= 10 * DAY; // a clock set back: the hold is measured on performance.now()
      s.advance(DAY - 1000);
      assert.equal(s.run('storeMarkerHold()'), true, how);
      s.advance(1000);
      assert.equal(s.run('storeMarkerHold()'), false, how);
    }
  });

  test('a marker write that succeeds starts no hold', () => {
    const s = tab();
    asks(s);
    s.answer(false);
    assert.equal(s.run('storeMarkerHold()'), false);
  });
});

describe('v1.1.4 review loop 1: an answer settles the stored state (DS-1)', () => {
  const raw = (list) => JSON.stringify(list);
  const silently = (s, writes) => { for (const [k, v] of writes) s.storage.map.set(k, v); };
  const X = [t('t_old', 'X from the old tab')];
  const X2 = [t('t_old', 'X2 from the old tab')];
  const X3 = [t('t_old', 'X3 from the old tab')];

  // The question is open (the old tab wrote X, marker 99), then a gap: a load (marker 100) and another tab's delete leave a sealed D that
  // no event announced, the re-check calls it g3 and the question stays open. An answer follows; then the old tab writes again (heard)
  // and, in a second gap with no load, a 1.1 tab writes R, a reorder with a new task that stamps nothing. The marker is still the one
  // the answer saw, so g1 resolves R: the tab adopts it and writes nothing. Before the fix the answer left `storeSeen.marker` at 99, g1
  // failed, the question asked and Put back overwrote R with the older list.
  for (const [name, putBack] of [['Keep', false], ['Put back', true]]) {
    test(`${name} after g3 takes the marker: the old tab's next write and a gap with no load resolve by g1, and the 1.1 change survives`, () => {
      const s = loadStore({ local: { ...sealedLocal(L1), [MARKER]: '99' }, state: { tasks: L1.map((x) => ({ ...x })) } });
      s.run('storeLoadBegin()');
      s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
      s.advance(250);
      assert.equal(s.questionOpen(), true);
      const D = [t('t_2', 'two')];
      silently(s, [[MARKER, '100'], [SEAL, sealOf(raw(D))], ['hw.tasks', raw(D)]]);
      s.run('storeResync()');
      s.advance(250);
      assert.equal(s.questionOpen(), true, 'g3: the question stays open');
      s.answer(putBack);
      s.advance(250);
      assert.equal(s.questionOpen(), false);
      assert.equal(s.run('storeSeen.marker'), '100', 'the answer is a consistent look: the marker is the stored one');
      s.other([['hw.tasks', raw(X2)]], { deliver: 'each' });
      s.advance(250);
      assert.equal(s.questionOpen(), true);
      const R = [t('t_2', 'two'), t('t_b', 'b')];
      silently(s, [[SEAL, sealOf(raw(R))], ['hw.tasks', raw(R)]]);
      s.run('storeResync()');
      s.advance(250);
      assert.equal(s.questionOpen(), false, 'g1: the marker has not moved since the answer');
      assert.equal(s.stored(), raw(R), 'the 1.1 tab\'s list is not overwritten');
      assert.deepEqual(s.titles(), ['two', 'b']);
    });
  }

  test('the held answer (g3 at the re-check) takes the marker as well: Keep, held, then the same later gap', () => {
    const s = loadStore({ local: { ...sealedLocal(L1), [MARKER]: '99' }, state: { tasks: L1.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    // the click's fresh read is a sealed string nobody announced: the answer is held, and g3 decides it
    const D = [t('t_2', 'two')];
    silently(s, [[MARKER, '100'], [SEAL, sealOf(raw(D))], ['hw.tasks', raw(D)]]);
    s.answer(false);
    assert.equal(s.run('storeDeciding'), true);
    s.advance(250);
    assert.equal(s.run('storeDeciding'), false);
    assert.equal(s.run('storeSeen.marker'), '100');
    s.other([['hw.tasks', raw(X3)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    const R = [t('t_2', 'two'), t('t_b', 'b')];
    silently(s, [[SEAL, sealOf(raw(R))], ['hw.tasks', raw(R)]]);
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false);
    assert.equal(s.stored(), raw(R));
  });
});

describe('v1.1.4 review loop 1: the third case in a batch whose first event is already behind the stored list (PB-1)', () => {
  const raw = (list) => JSON.stringify(list);
  const X1 = [t('t_old', 'X1 from the old tab')];
  const X3 = [t('t_old', 'X3 from the old tab')];
  const E1 = [t('t_1', 'one from B'), t('t_2', 'two')];
  const pair = (list) => [[SEAL, sealOf(raw(list))], ['hw.tasks', raw(list)]];
  const loadOf = (list) => [[MARKER, '1700000000000'], [SEAL, sealOf(raw(list))]];

  test('two old-tab writes and a third tab\'s reseal of the second, handed over in one batch: the tab asks, and Put back writes its list', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X1)]], { deliver: 'hold' });
    s.other([['hw.tasks', raw(X3)]], { deliver: 'hold' });
    s.other(loadOf(X3), { deliver: 'hold' });
    s.release();
    s.advance(300);
    assert.equal(s.questionOpen(), true, 'the first event\'s read already saw X3 sealed: that is the old tab\'s string, not a 1.1 write');
    assert.deepEqual(s.titles(), ['one', 'two']);
    s.log.length = 0;
    s.answer(true);
    s.advance(250);
    assert.equal(s.stored(), raw(L1));
  });

  test('a 1.1 pair that follows an old-tab write in the same batch is still adopted with no question', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X1)]], { deliver: 'hold' });
    s.other(pair(E1), { deliver: 'hold' });
    s.release();
    s.advance(300);
    assert.equal(s.questions.length, 0);
    assert.equal(s.questionOpen(), false);
    assert.deepEqual(s.titles(), ['one from B', 'two']);
    assert.equal(s.run('storeDeciding'), false);
  });

  test('two 1.1 pairs in one batch are adopted with no question', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other(pair(E1), { deliver: 'hold' });
    s.other(pair([t('t_1', 'one from B, again'), t('t_2', 'two')]), { deliver: 'hold' });
    s.release();
    s.advance(300);
    assert.equal(s.questions.length, 0);
    assert.deepEqual(s.titles(), ['one from B, again', 'two']);
  });

  test('B\'s pair, then the old tab\'s write and a load\'s reseal of it, all in one batch: the tab asks', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other(pair(E1), { deliver: 'hold' });
    s.other([['hw.tasks', raw(X1)]], { deliver: 'hold' });
    s.other(loadOf(X1), { deliver: 'hold' });
    s.release();
    s.advance(300);
    assert.equal(s.questionOpen(), true, 'the old tab\'s X1 is the stored list, resealed: it is not B\'s edit');
    assert.deepEqual(s.titles(), ['one from B', 'two']);
  });
});

describe('v1.1.4 fix loop 2: a foreign string whose decision has ended never makes a question about a later 1.1 write (PB-1b)', () => {
  // storeSeen.last keeps the old tab's string X with the verdict 'foreign' after the decision about it has ended. The ahead-of-the-events
  // rule of PB-1 may start a decision for a sealed string that isn't X, but only a string received as foreign may be asked about.
  const raw = (list) => JSON.stringify(list);
  const silently = (s, writes) => { for (const [k, v] of writes) s.storage.map.set(k, v); };
  const X = [t('t_old', 'X from the old tab')];
  const sealedPair = (list) => [[SEAL, sealOf(raw(list))], ['hw.tasks', raw(list)]];
  const withOpenQuestion = () => {
    const s = loadStore({ local: { ...sealedLocal(L1), [MARKER]: '99' }, state: { tasks: L1.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    return s;
  };
  const laterWriteIsAdopted = (s, P) => {
    silently(s, sealedPair(P)); // another 1.1 tab writes P; this tab hears nothing
    s.run('storeResync()');
    s.advance(300);
    const asked = s.questionOpen();
    if (asked) { s.answer(true); s.advance(500); }
    assert.equal(asked, false, 'no question about a string a 1.1 tab wrote');
    assert.equal(s.stored(), raw(P), 'the 1.1 tab\'s list is still the stored one');
    assert.deepEqual(s.titles(), P.map((x) => x.title));
  };

  for (const [name, answer] of [
    ['another 1.1 tab answered Put back (the question resolves by step 4)', [L1, 'putback']],
    ['another 1.1 tab wrote a list this tab missed (the question resolves by g1)', [[t('t_1', 'one'), t('t_2', 'two'), t('t_y', 'y')], 'edit']],
  ]) {
    test(`after a question resolved in a gap: ${name}, a later unheard 1.1 write P is adopted and never put back over`, () => {
      const s = withOpenQuestion();
      silently(s, sealedPair(answer[0]));
      s.run('storeResync()');
      s.advance(250);
      assert.equal(s.questionOpen(), false, 'resolved');
      assert.equal(s.run('storeSeen.last.verdict'), 'foreign', 'the old tab\'s X is still the newest string heard');
      laterWriteIsAdopted(s, [...answer[0], t('t_p', 'p from the 1.1 tab')]);
    });
  }

  test('after this tab\'s own Put back write failed, a later unheard 1.1 write P is adopted and never put back over', () => {
    const s = withOpenQuestion();
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.answer(true);
    s.advance(300);
    s.storage.failSetItem(() => false);
    assert.equal(s.questionOpen(), false);
    assert.equal(s.stored(), raw(X), 'the failed write changed nothing');
    laterWriteIsAdopted(s, [t('t_1', 'one'), t('t_p', 'p from the 1.1 tab')]);
  });
});

describe('v1.1.4 review loop 1: rules of item 1 that no test pinned (DS-2)', () => {
  const raw = (list) => JSON.stringify(list);
  const pair = (list) => [[SEAL, sealOf(raw(list))], ['hw.tasks', raw(list)]];
  const loadOf = (list, at = '1700000000000') => [[MARKER, at], [SEAL, sealOf(raw(list))]];
  const silently = (s, writes) => { for (const [k, v] of writes) s.storage.map.set(k, v); };
  const marker = (s) => s.run('storeSeen.marker');
  const isForeign = (s, list) => s.run(`storeSeen.foreign.has(${JSON.stringify(sealOf(raw(list)))})`);
  const X = [t('t_old', 'X from the old tab')];
  const Z = [t('t_old', 'Z from the old tab')];

  test('(a) storeRespond takes the marker for a sealed read: after the third case a later gap with no load resolves by g1, and nothing is written', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' }); // the old tab's X: a decision starts
    s.other(loadOf(X, '100'), { deliver: 'each' }); // a heard load reseals it within the 250 ms
    s.advance(250);
    assert.equal(s.questionOpen(), true); // the third case: asked although the stored seal matches
    assert.equal(marker(s), '100', 'asking about a sealed list is a consistent look');
    s.log.length = 0;
    // a 1.1 tab changes the list (a reorder and a new task: no stamp) and the tab misses it, no load in between
    const R = [t('t_2', 'two'), t('t_1', 'one'), t('t_b', 'b')];
    silently(s, pair(R));
    s.run('storeResync()');
    s.advance(250);
    assert.equal(s.questionOpen(), false, 'g1: the marker has not moved since the question was asked');
    assert.deepEqual(s.titles(), ['two', 'one', 'b']);
    assert.deepEqual(s.log, []);
  });

  test('(b) a look while the question waits: a heard load that reseals a string already seen as foreign (not the question\'s, not the last one) takes the marker', () => {
    const s = tab({ local: { ...sealedLocal(L1), [MARKER]: '99' } });
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questions.length, 0); // waiting behind the item dialog
    // the old tab's Z lands with no event; a look sees it under the old seal and files its seal under foreign (it is not the last string heard)
    silently(s, [['hw.tasks', raw(Z)]]);
    s.run('storeSync()');
    assert.equal(isForeign(s, Z), true);
    assert.equal(marker(s), '99');
    // a load is heard and reseals Z: the look takes the marker because Z's seal is a foreign one this tab knows
    silently(s, [[MARKER, '100']]);
    s.other([[SEAL, sealOf(raw(Z))]], { deliver: 'each' });
    assert.equal(marker(s), '100');
  });

  test('(c) a read of the last string received as a 1.1 write, under another seal, is not foreign (events noted before the load had finished)', () => {
    const E = [t('t_1', 'one from B'), t('t_2', 'two')];
    const s = tab({ state: { loaded: false } });
    s.run('storeLoadBegin()');
    s.other(pair(E), { deliver: 'each' }); // the events are noted ('11') and nothing else happens before state.loaded
    s.other([[SEAL, sealOf(raw([t('t_3', 'three')]))]], { deliver: 'each' }); // B's next write has begun: its seal is stored over E
    assert.equal(s.run('storeSeen.last.verdict'), '11');
    s.run('state.loaded = true');
    s.run('storeResync()'); // reads E under a seal that isn't its own
    assert.equal(isForeign(s, E), false, 'the string a 1.1 tab wrote is never filed as the old tab\'s');
  });

  test('(d) after Keep of the old tab\'s X, a look at X (sealed by Keep) starts no decision and asks nothing again', () => {
    const s = tab();
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.answer(false); // Keep: X is this tab's list now, sealed, while the last string heard is still X with the verdict 'foreign'
    s.advance(250);
    assert.equal(s.questions.length, 1);
    s.run('storeSync()');
    s.advance(300);
    assert.equal(s.run('storeDeciding'), false);
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.titles(), ['X from the old tab']);
  });
});

describe('v1.1.4 parent fix after loop 2: a stale foreign string starts no decision after a pageshow (PB-1b-2)', () => {
  // A decision that ended (resolved in a gap, or this tab's own Put back write failed) leaves the old tab's X as storeSeen.last.
  // After a bfcache gap that hid B's sealed edit P, pageshow's storeResync must adopt P at once: a 250 ms decision started from the
  // stale X would receive B's later Put back of P (a list event alone: P's seal is already stored) as foreign, ask, and Put back
  // would write over P. The Opus recheck of loop 2 found it (its enumeration: no sequence that the code before PB-1 handled is lost).
  const raw = (l) => JSON.stringify(l);
  const X = [t('t_old', 'X from the old tab')];
  const X2 = [t('t_old2', 'X2 from the old tab')];
  const silently = (s, writes) => { for (const [k, v] of writes) s.storage.map.set(k, v); };

  const endings = {
    'resolved in a gap by step 4 (B put L1 back, unheard)': (s) => { silently(s, [[SEAL, sealOf(raw(L1))], ['hw.tasks', raw(L1)]]); s.run('storeResync()'); s.advance(250); },
    'resolved in a gap by g1 (B wrote Y, unheard)': (s) => { const Y = [...L1, t('t_y', 'y')]; silently(s, [[SEAL, sealOf(raw(Y))], ['hw.tasks', raw(Y)]]); s.run('storeResync()'); s.advance(250); s.advance(250); },
    "this tab's Put back write failed": (s) => { s.storage.failSetItem((k) => k === 'hw.tasks'); s.answer(true); s.advance(300); s.storage.failSetItem(() => false); },
  };

  for (const [name, end] of Object.entries(endings)) {
    for (const deliver of ['each', 'hold']) {
      test(`${name}; bfcache hides B's P, pageshow, then within 250 ms the old tab writes and B puts P back (${deliver})`, () => {
        const s = loadStore({ local: { ...sealedLocal(L1), [MARKER]: '99' }, state: { tasks: L1.map((x) => ({ ...x })) } });
        s.run('storeLoadBegin()');
        s.other([['hw.tasks', raw(X)]], { deliver: 'each' });
        s.advance(250);
        assert.equal(s.questionOpen(), true);
        end(s);
        assert.equal(s.questionOpen(), false);
        assert.equal(s.run('storeSeen.last.verdict'), 'foreign', 'the stale last');
        const base = JSON.parse(s.stored());
        const P = [...base, t('t_p', 'p from B', { updatedAt: Date.now() + 1e7 })];
        silently(s, [[SEAL, sealOf(raw(P))], ['hw.tasks', raw(P)]]); // B's edit, while this tab is in the bfcache
        s.run('storeResync()'); // pageshow (persisted)
        s.other([['hw.tasks', raw(X2)]], { deliver }); // the old tab writes
        s.other([[SEAL, sealOf(raw(P))], ['hw.tasks', raw(P)]], { deliver }); // B's Put back of P: the seal is unchanged, a list event alone
        s.release();
        s.advance(300);
        const asked = s.questionOpen();
        if (asked) { s.answer(true); s.advance(600); }
        assert.equal(s.stored(), raw(P), `P is still stored (question asked: ${asked})`);
      });
    }
  }
});
