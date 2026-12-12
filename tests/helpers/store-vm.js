// Loads classic's js/store.js into a vm context with fakes, for the unit tests of the storage layer (v1.1.2).
//
//   const s = loadStore({ local: { 'hw.tasks': '[]' }, state: { loaded: true } });
//   s.run('tasksCommit({ apply(list) { list.push({ id: "t_1" }); return list; } })');
//
// The context has a Map-backed `localStorage` (every write attempt is in `s.log`, failed ones marked), a `confirm` and an
// `alert` (and a `prompt`) that record their calls, a Put back question (a dialog of the page: `s.questions` records each opening
// with the list shown then, `s.questionOpen()` says whether it is on screen, and `s.answer(true|false)` clicks a button; with
// `putBackAnswers: [..]` (or `true` for always OK) the answers are given at once, inside the opening, which suits a test that is not
// about what happens while the question is open), a manual clock (`s.advance(ms)` runs the due timers: the 250 ms re-read and the
// settle after a dialog; `performance.now()` reads the same clock), and a `state`
// and a `uid` as classic's globals.js has them. `storeUI` is stubbed: the hooks record into `s.events`, and
// `s.sandbox.blocked` is what `storeUI.adoptBlocked()` answers (the dialog with unsaved input) and `s.sandbox.dragging` what `storeUI.dragging()` answers (a card is being dragged). Values that come out of the context are made of the
// context's own Array and Object, so compare them through `s.plain(value)` (a JSON round trip) with `assert.deepEqual`.
//
// store.js is read through paths.js (classicPath), like every test that reads classic's files.

import fs from 'node:fs';
import vm from 'node:vm';
import { classicPath } from './paths.js';

export { sealOf, sealedLocal } from './seal.js'; // computed here, independently of store.js

/** A Map-backed localStorage. `failSetItem(predicate)` makes the matching setItem calls throw (a full disk). */
export function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  const log = []; // { op: 'set'|'remove', key, value?, failed? } in call order
  let failing = null;
  const api = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => {
      const text = String(value);
      if (failing && failing(key, text)) {
        log.push({ op: 'set', key, value: text, failed: true });
        throw new Error('QuotaExceededError');
      }
      log.push({ op: 'set', key, value: text });
      map.set(key, text);
    },
    removeItem: (key) => {
      log.push({ op: 'remove', key });
      map.delete(key);
    },
    clear: () => map.clear(),
  };
  return { map, log, api, failSetItem: (predicate) => { failing = predicate; } };
}

export function loadStore({ local = {}, state = {}, confirmAnswers = [], promptAnswers = [], putBackAnswers = null, globals = {} } = {}) {
  const storage = fakeStorage(local);
  const timers = [];
  let now = 0;
  const confirms = [];
  const alerts = [];
  const prompts = [];
  const questions = [];
  const events = [];
  const warns = [];
  const held = [];
  const sandbox = {
    localStorage: storage.api,
    blocked: false,
    dragging: false,
    events,
    confirm: (message) => {
      confirms.push({ message, shown: JSON.parse(vm.runInContext('JSON.stringify(state.tasks)', ctx)) });
      return confirmAnswers.length ? confirmAnswers.shift() : true;
    },
    alert: (message) => alerts.push(message),
    prompt: (message, value) => { prompts.push({ message, value }); return promptAnswers.length ? promptAnswers.shift() : null; },
    performance: { now: () => now },
    // the page's dialog: the question is recorded, and answered at once only when the test gave the answers
    putBackAsked: (message, shown) => {
      questions.push({ message, shown: JSON.parse(shown) });
      if (putBackAnswers === null) return;
      const answer = putBackAnswers === true ? true : putBackAnswers.length ? putBackAnswers.shift() : true;
      vm.runInContext(`storePutBackAnswer(${answer})`, ctx);
    },
    setTimeout: (fn, ms) => {
      timers.push({ fn, at: now + ms });
      return timers.length;
    },
    // what the page's own console gives store.js: warnings are recorded (`s.warns`), the rest is dropped
    console: { log() {}, info() {}, error() {}, warn: (...args) => warns.push(args) },
    // the browser APIs that file ids and data URLs need (v1.1.3); `globals` replaces any of them (a fake crypto, say)
    crypto: globalThis.crypto, atob: globalThis.atob, Blob: globalThis.Blob, Uint8Array: globalThis.Uint8Array, TextEncoder: globalThis.TextEncoder,
    ...globals,
  };
  const ctx = vm.createContext(sandbox);
  const init = { tasks: [], sort: 'manual', loaded: true, unreadable: false, ...state };
  vm.runInContext(`var state = ${JSON.stringify(init)}; var uid = (() => { let n = 0; return () => 't_new' + (++n); })();`, ctx);
  vm.runInContext(fs.readFileSync(classicPath('js', 'store.js'), 'utf8'), ctx, { filename: 'js/store.js' });
  vm.runInContext(`
    storeUI.render = () => events.push('render');
    storeUI.setBusy = (on) => events.push(on ? 'busy' : 'idle');
    storeUI.adoptBlocked = () => blocked;
    storeUI.dragging = () => dragging;
    storeUI.onUnreadable = () => events.push('unreadable');
    storeUI.onReadable = () => events.push('readable');
    storeUI.onSealBroken = () => events.push('sealBroken');
    storeUI.onWriteFailed = () => events.push('writeFailed');
    storeUI.putBackOpen = (message) => { events.push('question'); putBackAsked(message, JSON.stringify(state.tasks)); };
    storeUI.putBackClose = () => events.push('questionClosed');
  `, ctx);
  return {
    sandbox,
    storage,
    log: storage.log,
    confirms,
    alerts,
    prompts,
    questions,
    events,
    /** What store.js passed to console.warn, one array of arguments per call. */
    warns,
    /** Evaluate code in the context (top-level const and let of store.js are visible). */
    run: (code) => vm.runInContext(code, ctx),
    /** A value out of the context as plain data of this realm. */
    plain: (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value))),
    /** Run every timer due within `ms` of the manual clock, in order. */
    advance(ms) {
      now += ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= now).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        due.fn();
      }
    },
    pendingTimers: () => timers.length,
    /**
     * Another tab's writes (v1.1.4, B29). `writes` is a list of [key, value] pairs written in order to the fake storage without
     * touching `s.log` (which holds this tab's own writes only): a null value removes the key, and ['clear'] clears the storage.
     * Each write records one `storage` event for a key whose value changed ({ key, oldValue, newValue }; a clear is one event with a
     * null key), and a setItem with an unchanged value records none. `deliver` says when the events reach the tab: 'after' (the
     * default) after all of the group's writes, 'each' right after its own write (the usual order in a browser: a seal event is read
     * before its list lands) and 'hold' not until `s.release()`. Handing an event over does what the page's listener does: for
     * hw.tasks, hw.tasksSeal and a null key it calls storeNoteEvent(e) and then storeSync(); for any other key (the marker) nothing.
     * A write through `s.storage.map` stays silent (a gap), and a bare storeSync() is a look with no event.
     */
    other(writes, { deliver = 'after' } = {}) {
      const group = [];
      const handOver = (e) => {
        if (e.key !== null && e.key !== 'hw.tasks' && e.key !== 'hw.tasksSeal') return;
        sandbox.__event = e;
        vm.runInContext('if (typeof storeNoteEvent === "function") storeNoteEvent(__event); storeSync();', ctx); // TEMP-GUARD
      };
      for (const [key, value] of writes) {
        let event = null;
        if (key === 'clear') {
          storage.map.clear();
          event = { key: null, oldValue: null, newValue: null };
        } else {
          const oldValue = storage.map.has(key) ? storage.map.get(key) : null;
          const newValue = value === null || value === undefined ? null : String(value);
          if (newValue === null) storage.map.delete(key);
          else storage.map.set(key, newValue);
          if (oldValue !== newValue) event = { key, oldValue, newValue };
        }
        if (!event) continue;
        if (deliver === 'each') handOver(event);
        else group.push(event);
      }
      if (deliver === 'after') for (const e of group) handOver(e);
      else if (deliver === 'hold') held.push(...group);
    },
    /** Hand over every event that a 'hold' group kept, in order (a batch after a browser dialog, or a busy tab). */
    release() {
      while (held.length) {
        const e = held.shift();
        if (e.key !== null && e.key !== 'hw.tasks' && e.key !== 'hw.tasksSeal') continue;
        sandbox.__event = e;
        vm.runInContext('if (typeof storeNoteEvent === "function") storeNoteEvent(__event); storeSync();', ctx); // TEMP-GUARD
      }
    },
    /** Is the Put back question on screen? */
    questionOpen: () => vm.runInContext('storeQuestionOpen', ctx),
    /** Click a button of the Put back question: true is "Put back", false is "Keep the other tab's list". */
    answer: (putBack) => vm.runInContext(`storePutBackAnswer(${!!putBack})`, ctx),
    stored: (key = 'hw.tasks') => storage.api.getItem(key),
    get state() {
      return JSON.parse(vm.runInContext('JSON.stringify(state)', ctx));
    },
    /** The tasks this tab shows: the titles, in order. */
    titles() {
      return JSON.parse(vm.runInContext('JSON.stringify(state.tasks.map(t => t.title))', ctx));
    },
  };
}

/** A task as classic stores it. */
export function t(id, title, extra = {}) {
  return { id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1700000000000, ...extra };
}
