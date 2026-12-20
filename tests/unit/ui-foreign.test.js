// Unit tests of src/ui/foreign.js (v1.3.8, item 20): the old-tab question over a fake store, exporter and dialogs (the seam of v1.3.7's L5) and the small fake
// document of tests/helpers/fake-ui-dom.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the question dismissible; Put back offered for
// a shadow question; the question not closing when pendingForeign becomes null; a second instance opened beside the first; two answers in flight; an error
// result swallowed; a stale-question result (not-pending) shown as an error; the cross left on.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { watchForeign } from '../../src/ui/foreign.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

const MEMORY = { source: 'memory', cause: 'full' };
const SHADOW = { source: 'shadow', cause: 'unavailable' };

function world(pending = null) {
  const dom = createFakeUiDom();
  const log = { opens: [], runs: 0, answers: [], busy: [], closed: [], subs: 0, unsubs: 0 };
  const st = { pendingForeign: pending };
  const w = { listeners: new Map(), resolve: undefined };
  const store = {
    state: () => st,
    on(name, fn) { log.subs += 1; w.listeners.set(name, fn); return () => { log.unsubs += 1; w.listeners.delete(name); }; },
    resolveForeign(answer) {
      log.answers.push(answer);
      return w.resolve !== undefined ? w.resolve(answer) : Promise.resolve({ status: 'written' });
    },
  };
  const exporter = { run() { log.runs += 1; return Promise.resolve(); } };
  const dialogs = {
    openDialog(doc, opts) {
      const d = deferred();
      const handle = {
        opts,
        close(v) { log.closed.push(v ?? 'dismiss'); d.resolve(v ?? 'dismiss'); },
        setBusy(on) { log.busy.push(on); },
        result: d.promise,
      };
      log.opens.push(handle);
      return handle;
    },
  };
  const watch = () => watchForeign(dom.doc, { store, exporter, dialogs });
  const set = (p) => {
    st.pendingForeign = p;
    w.listeners.get('state')?.(st);
  };
  return { dom, log, st, w, store, watch, set };
}

const press = (h, value) => h.opts.onAction(value, h);
const alertOf = (h) => h.opts.content[1];

describe('the question', () => {
  test('nothing is shown without a pending question; it opens when one arrives, once', () => {
    const w = world();
    w.watch();
    assert.equal(w.log.opens.length, 0);
    w.set(MEMORY);
    assert.equal(w.log.opens.length, 1);
    w.set({ ...MEMORY });
    w.set(MEMORY);
    assert.equal(w.log.opens.length, 1, 'a single instance');
  });

  test('a question pending at the start is shown at once', () => {
    const w = world(MEMORY);
    w.watch();
    assert.equal(w.log.opens.length, 1);
  });

  test('its shape: not dismissible, no cross, the title has the focus, three actions that stay open, the memory text', () => {
    const w = world(MEMORY);
    w.watch();
    const { opts } = w.log.opens[0];
    assert.equal(opts.dismissible, false);
    assert.equal(opts.closeButton, false);
    assert.equal(opts.initialFocus, 'title');
    assert.equal(opts.className, 'mp-foreign');
    assert.equal(opts.title, 'An older tab replaced your tasks');
    assert.deepEqual(opts.actions.map((a) => [a.label, a.value, a.kind ?? null, a.closes]), [
      ['Put back the tasks shown here', 'put-back', 'primary', false], ["Keep the other tab's list", 'keep', null, false], ['Export them', 'export', null, false],
    ]);
    assert.equal(opts.content[0], "Another tab running an older version just replaced your tasks, and no safety copy could be saved (storage is full). Put back the tasks shown here, or keep the other tab's list?");
    assert.equal(alertOf(w.log.opens[0]).getAttribute('role'), 'alert');
    assert.equal(alertOf(w.log.opens[0]).textContent, '');
  });

  test('a shadow question has no Put back and its own words', () => {
    const w = world(SHADOW);
    w.watch();
    const { opts } = w.log.opens[0];
    assert.deepEqual(opts.actions.map((a) => a.value), ['keep', 'export']);
    assert.match(opts.content[0], /^An older version changed your tasks before this page opened, and no safety copy could be saved \(storage didn't respond\)\. Keep the stored list to go on\.$/);
  });

  test('it closes itself when pendingForeign becomes null, and a new question opens a new one', () => {
    const w = world(MEMORY);
    w.watch();
    w.set(null);
    assert.deepEqual(w.log.closed, ['resolved']);
    w.set(MEMORY);
    assert.equal(w.log.opens.length, 2);
  });

  test('dispose unsubscribes and closes the question', () => {
    const w = world(MEMORY);
    const watch = w.watch();
    watch.dispose();
    assert.equal(w.log.unsubs, 1);
    assert.deepEqual(w.log.closed, ['resolved']);
    w.set(null);
    watch.dispose();
    assert.equal(w.log.unsubs, 1);
  });
});

describe('the answers', () => {
  test('Export runs the page\'s exporter and the question stays', async () => {
    const w = world(MEMORY);
    w.watch();
    press(w.log.opens[0], 'export');
    await settle();
    assert.equal(w.log.runs, 1);
    assert.deepEqual(w.log.closed, []);
    assert.deepEqual(w.log.busy, []);
  });

  test('Keep and Put back call resolveForeign with their answer and the dialog is busy meanwhile; the state closes it', async () => {
    for (const [value, answer] of [['keep', 'keep'], ['put-back', 'putBack']]) {
      const w = world(MEMORY);
      w.watch();
      const gate = deferred();
      w.w.resolve = () => gate.promise;
      press(w.log.opens[0], value);
      assert.deepEqual(w.log.answers, [answer]);
      assert.deepEqual(w.log.busy, [true]);
      w.set(null); // the state arrives before the promise settles
      gate.resolve({ status: 'written' });
      await settle();
      assert.deepEqual(w.log.closed, ['resolved']);
      assert.deepEqual(w.log.busy, [true], 'a closed question is not set busy again');
    }
  });

  test('a written result that leaves the state pending frees the dialog again (it never traps)', async () => {
    const w = world(MEMORY);
    w.watch();
    press(w.log.opens[0], 'keep');
    await settle();
    assert.deepEqual(w.log.busy, [true, false]);
    assert.deepEqual(w.log.closed, []);
    assert.equal(alertOf(w.log.opens[0]).textContent, '');
  });

  test('a written result with the state already null closes the question', async () => {
    const w = world(MEMORY);
    w.watch();
    w.w.resolve = () => { w.st.pendingForeign = null; return Promise.resolve({ status: 'written' }); };
    press(w.log.opens[0], 'keep');
    await settle();
    assert.deepEqual(w.log.closed, ['resolved']);
  });

  test('two clicks while an answer is in flight make one call', async () => {
    const w = world(MEMORY);
    w.watch();
    const gate = deferred();
    w.w.resolve = () => gate.promise;
    press(w.log.opens[0], 'keep');
    press(w.log.opens[0], 'put-back');
    press(w.log.opens[0], 'keep');
    assert.deepEqual(w.log.answers, ['keep']);
    gate.resolve({ status: 'written' });
    await settle();
  });

  test('an error result shows its sentence in the dialog and frees it; the question stays', async () => {
    const w = world(MEMORY);
    w.watch();
    w.w.resolve = () => Promise.resolve({ status: 'failed', cause: 'full' });
    press(w.log.opens[0], 'keep');
    await settle();
    assert.match(alertOf(w.log.opens[0]).textContent, /storage is full/);
    assert.deepEqual(w.log.busy, [true, false]);
    assert.deepEqual(w.log.closed, []);
    // the next try clears the sentence
    const gate = deferred();
    w.w.resolve = () => gate.promise;
    press(w.log.opens[0], 'keep');
    assert.equal(alertOf(w.log.opens[0]).textContent, '');
    gate.resolve({ status: 'written' });
    await settle();
  });

  test('not-pending, no-memory and unreadable close the question without a word', async () => {
    for (const reason of ['not-pending', 'no-memory', 'unreadable']) {
      const w = world(MEMORY);
      w.watch();
      w.w.resolve = () => Promise.resolve({ status: 'refused', reason });
      press(w.log.opens[0], 'put-back');
      await settle();
      assert.deepEqual(w.log.closed, ['resolved'], reason);
    }
  });

  test('another refusal is an error sentence, never a success', async () => {
    const w = world(MEMORY);
    w.watch();
    w.w.resolve = () => Promise.resolve({ status: 'refused', reason: 'something-new' });
    press(w.log.opens[0], 'keep');
    await settle();
    assert.match(alertOf(w.log.opens[0]).textContent, /Nothing was changed\./);
    assert.deepEqual(w.log.closed, []);
  });

  test('a rejection (a wiring bug) is thrown again from a timer, the sentence shows and the dialog is freed', async () => {
    const w = world(MEMORY);
    w.watch();
    w.w.resolve = () => Promise.reject(new TypeError('boom'));
    const seen = [];
    const original = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => original(() => { try { fn(...rest); } catch (e) { seen.push(e.message); } }, ms);
    try {
      press(w.log.opens[0], 'keep');
      await new Promise((resolve) => original(resolve, 10));
    } finally {
      globalThis.setTimeout = original;
    }
    assert.deepEqual(seen, ['boom']);
    assert.notEqual(alertOf(w.log.opens[0]).textContent, '');
    assert.deepEqual(w.log.busy, [true, false]);
  });
});

describe('the arguments', () => {
  test('wrong arguments are TypeErrors that name the function and the field', () => {
    const w = world();
    const base = { store: w.store, exporter: { run() {} }, dialogs: { openDialog() {} } };
    assert.throws(() => watchForeign(null, base), /watchForeign: doc must be a document/);
    assert.throws(() => watchForeign(w.dom.doc, null), /watchForeign: options must be an object/);
    assert.throws(() => watchForeign(w.dom.doc, { ...base, store: {} }), /watchForeign: store must be a store/);
    assert.throws(() => watchForeign(w.dom.doc, { ...base, exporter: {} }), /watchForeign: exporter must be an exporter/);
    assert.throws(() => watchForeign(w.dom.doc, { ...base, dialogs: {} }), /watchForeign: dialogs must have openDialog/);
  });
});
