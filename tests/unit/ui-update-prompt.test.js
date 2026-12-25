// src/ui/update-prompt.js (v1.7.0, the brief's item 5; v1.7.1, its item 5), in Node over the fake DOM (tests/helpers/fake-ui-dom.js, live), with a fake
// store, a fake update check, a fake worker side and mocked timers: `outdated()` marking the store before the page, the prompt shown once, ✕ and the four
// hours, the focus after ✕ and while it waits, the third failed check, the live region and every `updateText`; and (v1.7.1) Reload with and without a worker,
// the safe path (what it waits for, how long, in what order, what it says), a dialog's "Update ready" line, a build taken without a press, the notices'
// Reload and `status()`. What CSS does (hidden under a toast, under a dialog's backdrop, the room for it) is newapp-css.test.js' and updates.spec.js'.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the page touched before
// `markOutdated`, the prompt drawn again at each verdict, ✕ for good, ✕ forgotten at once, a second `reloadPage`, the look before the export's own dialog can
// open, no offline look (at the press, after the wait), the focus lost to the body after ✕, while waiting, under a toast or after a dialog from the prompt
// closes over one, a focus that scrolls the page, the failure toast early, twice, over a toast or a dialog, in a hidden or outdated tab, and the region turned
// off when the page was not clear. v1.7.1: a check in a tab without a worker; a failed download reloading all the same; the 30 s over the user's work too, or
// for each wait anew; no look at new work after the wait; `dialog[open]`; a dialog of the press waited for, or never again once used, or used by Tab or by
// About's Reload; no toast rule, or for any toast; the toasts' 30 s for each; the note with its text at once, twice, below the top dialog, left in an exempt
// one; `taken()` during a Reload forgotten, its failure shown, or a second safe path; ✕ hiding a running step; the notice's Reload plain in a served tab.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import {
  FAILURES_SAID, HOLD_MS, LATER_MS, QUIET_MS, UPDATE_WORDS, createUpdatePrompt, updateText,
} from '../../src/ui/update-prompt.js';
import { ACTION_TOAST_MS } from '../../src/ui/toasts.js';
import { backupWhen } from '../../src/ui/data-model.js';

const navigatorOf = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let online;
/** Let every promise, and the prompt's own MessageChannel steps, run (`setImmediate` is not mocked). */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  online = true;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return online; } } });
});
afterEach(() => {
  mock.timers.reset();
  Object.defineProperty(globalThis, 'navigator', navigatorOf);
});

/** A page with the static elements the prompt knows: #app (the list, the calendar's title, a button and a link), #toasts and #update-prompt. */
function page() {
  const w = createFakeUiDom({ live: true });
  const { doc } = w;
  const el = (tag, id, parent = doc.body) => {
    const e = doc.createElement(tag);
    e.id = id;
    parent.append(e);
    return e;
  };
  const app = el('div', 'app');
  app.setAttribute('data-view', 'list');
  const button = el('button', 'new-button', app);
  const list = el('section', 'list', app);
  const calendar = el('h3', 'cal-title', app);
  const toasts = el('div', 'toasts');
  const box = el('div', 'update-prompt');
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  doc.visibilityState = 'visible';
  const dialogs = () => doc.body.byTag('dialog');
  doc.querySelectorAll = (selector) => {
    assert.ok(selector === 'dialog' || selector === 'dialog[open]', selector);
    return dialogs().filter((d) => selector === 'dialog' || d.open);
  };
  doc.querySelector = (selector) => {
    assert.equal(selector, '.toast.toast-error, .toast > .toast-action');
    return doc.body.find((n) => n.classList.contains('toast') && (n.classList.contains('toast-error') || n.children.some((c) => c.classList.contains('toast-action'))))[0] ?? null;
  };
  let count = 0;
  /** A dialog as dialogs.js opens it: the last child of the body, with an input. */
  const openDialog = () => {
    count += 1;
    const d = el('dialog', `d${count}`);
    d.open = true;
    el('input', `d${count}-input`, d);
    return d;
  };
  /** A toast in `host` (#toasts unless given): `action` gives it a button, `error` makes it one. */
  const showToast = ({ host = toasts, action = false, error = false } = {}) => {
    const t = doc.createElement('div');
    t.className = error ? 'toast toast-error' : 'toast';
    if (action) {
      const b = doc.createElement('button');
      b.className = 'small toast-action';
      t.append(b);
    }
    host.append(t);
    return t;
  };
  // The document's own listeners (the fake keeps their names only), and `use`: an event as a user's in `target`, seen by the document first.
  const listeners = new Map();
  doc.addEventListener = (type, fn, capture) => { assert.equal(capture, true); listeners.set(type, [...(listeners.get(type) ?? []), fn]); };
  doc.removeEventListener = (type, fn, capture) => { assert.equal(capture, true); listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn)); };
  const use = (target, type = 'input', props = {}) => { for (const fn of listeners.get(type) ?? []) fn({ type, target, ...props }); };
  // Every change of the page calls the observers of <body> a task step later, as a browser does.
  const observers = new Set();
  doc.defaultView.MutationObserver = class {
    constructor(fn) { this.fn = fn; }
    observe(target, options) {
      if (target !== doc.body) return; // #toasts' own observer has its tests below
      assert.deepEqual(options, { childList: true, subtree: true });
      observers.add(this);
    }

    disconnect() { observers.delete(this); }
  };
  let writes = doc.changes;
  let queued = false;
  Object.defineProperty(doc, 'changes', {
    get: () => writes,
    set(n) {
      writes = n;
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        for (const o of [...observers]) o.fn();
      });
    },
  });
  return { doc, app, button, list, calendar, toasts, box, openDialog, showToast, use, listeners, observers };
}

/** A fake store: `markOutdated`, `state().outdated`, and `idle` over a set of pending kinds (`busy(kind)` returns its end). */
function fakeStore(log = []) {
  const pending = new Map();
  const waiters = [];
  const store = {
    outdated: false,
    /** The notices' kinds, as the store's `state().notices` holds them. */
    notices: [],
    idleCalls: [],
    markOutdated() { log.push('mark'); store.outdated = true; },
    state: () => ({ outdated: store.outdated, notices: store.notices.map((kind) => ({ id: kind, kind })) }),
    pending: () => Object.fromEntries(['save', 'import', 'restore', 'export', 'background'].map((k) => [k, pending.get(k) ?? 0])),
    busy(kind) {
      pending.set(kind, (pending.get(kind) ?? 0) + 1);
      return () => {
        pending.set(kind, pending.get(kind) - 1);
        for (const w of waiters.splice(0)) store.wait(w);
      };
    },
    wait(w) {
      if (w.kinds.every((k) => (pending.get(k) ?? 0) === 0)) w.resolve();
      else waiters.push(w);
    },
    idle({ kinds }) {
      store.idleCalls.push(kinds);
      return new Promise((resolve) => store.wait({ kinds, resolve }));
    },
  };
  return store;
}

/** A fake update check: `say(verdict)` moves the state and calls the listeners, as updates.js does; `check()` says `next`. */
function fakeUpdates() {
  const listeners = new Set();
  let last = null;
  let failures = 0;
  const u = {
    listeners,
    checks: 0,
    next: 'different',
    async check() {
      u.checks += 1;
      await null;
      u.say(u.next);
      return u.next;
    },
    state: () => ({ last, failures }),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    say(verdict) {
      if (verdict === 'failed') failures += 1;
      else if (verdict !== 'offline') failures = 0;
      last = { at: Date.now(), verdict };
      for (const fn of [...listeners]) fn({ last, failures });
    },
  };
  return u;
}

/** The page's side of the worker: not served unless told; `ready` and `takeOver` answer what they hold (a value, or a promise to wait for). */
function fakeWorker() {
  const w = {
    isServed: false,
    answer: 'plain',
    over: true,
    calls: [],
    served: () => w.isServed,
    async ready(last) { w.calls.push(['ready', last]); return w.answer; },
    async takeOver() { w.calls.push(['takeOver']); return w.over; },
  };
  return w;
}

function setup({ log = [], served = false } = {}) {
  const p = page();
  const store = fakeStore(log);
  const updates = fakeUpdates();
  const worker = fakeWorker();
  worker.isServed = served;
  const reloads = [];
  const toasts = [];
  const prompt = createUpdatePrompt(p.doc, {
    updates, store, worker, reloadPage: () => reloads.push(1), toast: (doc, options) => toasts.push(options),
  });
  updates.onChange((state) => { if (state.last.verdict === 'different') prompt.outdated(); }); // main.js' listener
  const steps = [];
  prompt.onStatus((t) => steps.push(t));
  const buttons = () => p.box.byTag('button');
  const reload = () => buttons().find((b) => b.textContent === UPDATE_WORDS.reload) ?? null;
  const later = () => buttons().find((b) => b.getAttribute('aria-label') === UPDATE_WORDS.later) ?? null;
  const text = () => p.box.byClass('update-text')[0]?.textContent ?? '';
  const live = () => p.box.getAttribute('aria-live');
  /** The "Update ready" lines in the page: the dialog each is in and its text. */
  const notes = () => p.doc.body.byClass('update-note').map((n) => [n.parent.id, n.textContent]);
  return { ...p, store, updates, worker, reloads, said: toasts, prompt, buttons, reload, later, text, live, steps, notes };
}

describe('outdated()', () => {
  test('marks the store before it touches the page', () => {
    const log = [];
    const s = setup({ log });
    const append = s.box.insertBefore.bind(s.box);
    s.box.insertBefore = (node, ref) => { log.push('page'); append(node, ref); };
    s.prompt.outdated();
    assert.equal(log[0], 'mark');
    assert.ok(log.includes('page'));
  });

  test('shows the message, Reload and ✕ (named Later) as text, never as a toast', () => {
    const s = setup();
    s.prompt.outdated();
    assert.equal(s.text(), 'A new version is available');
    assert.equal(s.reload().type, 'button');
    assert.equal(s.later().textContent, '✕');
    assert.equal(s.later().getAttribute('aria-label'), 'Later');
    assert.equal(s.buttons().length, 2);
    assert.equal(s.box.find((n) => n.className.split(' ').includes('toast')).length, 0);
    assert.equal(s.box.className.split(' ').includes('toast'), false);
  });

  test('a second verdict changes nothing in the page: shown once', () => {
    const s = setup();
    s.prompt.outdated();
    mock.timers.tick(QUIET_MS);
    const before = s.doc.changes;
    s.prompt.outdated();
    assert.equal(s.doc.changes, before);
    assert.equal(s.live(), 'off');
    assert.equal(s.buttons().length, 2);
  });
});

describe('✕', () => {
  test('empties the element for four hours; the first verdict after that shows it again; the store stays outdated', () => {
    const s = setup();
    s.prompt.outdated();
    s.later().click();
    assert.equal(s.box.nodes.length, 0);
    mock.timers.tick(LATER_MS - 60_000); // 3:59
    s.prompt.outdated();
    assert.equal(s.box.nodes.length, 0);
    assert.equal(s.store.outdated, true);
    mock.timers.tick(120_000); // 4:01
    s.prompt.outdated();
    assert.equal(s.text(), UPDATE_WORDS.available);
    assert.equal(s.buttons().length, 2);
  });

  test('the focus goes back to the element it came from', () => {
    const s = setup();
    s.prompt.outdated();
    s.button.focus();
    s.reload().fire('focusin', { relatedTarget: s.button });
    s.later().focus();
    s.later().click();
    assert.equal(s.doc.activeElement, s.button);
    assert.deepEqual(s.button.focusOptions, { preventScroll: true }, 'the page stays where it is');
  });

  test('else to the list, and in the calendar to its title: never to the body', () => {
    for (const [view, target] of [['list', 'list'], ['calendar', 'calendar']]) {
      const s = setup();
      s.app.setAttribute('data-view', view);
      s.prompt.outdated();
      s.later().fire('focusin', { relatedTarget: s.doc.body });
      s.later().focus();
      s.later().click();
      assert.equal(s.doc.activeElement, s[target], view);
    }
  });

  test('an element it came from that is gone or hidden is not used', () => {
    const s = setup();
    s.prompt.outdated();
    s.later().fire('focusin', { relatedTarget: s.button });
    s.button.remove();
    s.later().focus();
    s.later().click();
    assert.equal(s.doc.activeElement, s.list);
  });

  test('with the focus outside the prompt it moves nothing', () => {
    const s = setup();
    s.prompt.outdated();
    s.button.focus();
    s.later().click();
    assert.equal(s.doc.activeElement, s.button);
  });
});

describe('a toast over the focused prompt', () => {
  /** A MutationObserver the test fires by hand: `added()` puts a toast in and calls the observers of #toasts, as a browser does. */
  function watched() {
    const observers = [];
    class Observer {
      constructor(fn) { this.fn = fn; this.target = null; observers.push(this); }
      observe(target, options) { assert.deepEqual(options, { childList: true }); this.target = target; } // no safe path runs in these tests
      disconnect() { this.target = null; }
    }
    const p = page();
    p.doc.defaultView.MutationObserver = Observer;
    const prompt = createUpdatePrompt(p.doc, { updates: fakeUpdates(), store: fakeStore(), worker: fakeWorker(), reloadPage: () => {} });
    prompt.outdated();
    const [reload] = p.box.byTag('button');
    const change = () => { for (const o of observers) if (o.target === p.toasts) o.fn(); };
    const added = () => {
      const t = p.doc.createElement('div');
      p.toasts.append(t);
      change();
      return t;
    };
    return { ...p, prompt, reload, added, change, observers };
  }

  test('moves the focus out, to where it came from', () => {
    const s = watched();
    s.button.focus();
    s.reload.fire('focusin', { relatedTarget: s.button });
    s.reload.focus();
    s.added();
    assert.equal(s.doc.activeElement, s.button);
    assert.deepEqual(s.button.focusOptions, { preventScroll: true }, 'a toast scrolls nothing');
  });

  test('else to the list; the prompt itself, focused while it waits, counts too', () => {
    const s = watched();
    s.reload.focus();
    s.added();
    assert.equal(s.doc.activeElement, s.list);
    s.box.setAttribute('tabindex', '-1');
    s.box.focus();
    s.added();
    assert.equal(s.doc.activeElement, s.list);
  });

  test('a focus elsewhere stays, and so does one on the prompt when a toast only goes', () => {
    const s = watched();
    s.button.focus();
    const toast = s.added();
    assert.equal(s.doc.activeElement, s.button);
    s.reload.focus();
    toast.remove();
    s.change();
    assert.equal(s.doc.activeElement, s.reload);
  });

  /** The focus on Reload, then a dialog that takes it (its own focus events) and closes without giving it back: the focus is on the body. */
  function lostToDialog(s) {
    s.reload.fire('focusin', { relatedTarget: s.button });
    s.reload.focus();
    const dialog = s.openDialog();
    s.reload.fire('focusout', { relatedTarget: dialog });
    dialog.fire('focusin');
    dialog.fire('pointerdown');
    dialog.remove();
    dialog.open = false;
    s.doc.activeElement = s.doc.body;
  }

  test('a dialog opened from the prompt closes over a toast: the focus on the body goes back into the page', () => {
    const s = watched();
    lostToDialog(s);
    s.added();
    assert.equal(s.doc.activeElement, s.list);
  });

  test('a focus on the body is left alone once the user was elsewhere, and while a dialog is open', () => {
    for (const type of ['focusin', 'pointerdown']) {
      const s = watched();
      lostToDialog(s);
      s.button.fire(type);
      s.added();
      assert.equal(s.doc.activeElement, s.doc.body, type);
    }
    const s = watched();
    s.reload.fire('focusin', { relatedTarget: s.button });
    s.openDialog();
    s.doc.activeElement = s.doc.body;
    s.added();
    assert.equal(s.doc.activeElement, s.doc.body, 'a dialog is open');
    const never = watched();
    never.added();
    assert.equal(never.doc.activeElement, never.doc.body, 'the focus was never in the prompt');
  });

  test('dispose() disconnects the observer', () => {
    const s = watched();
    assert.equal(s.observers.length, 1);
    s.prompt.dispose();
    s.reload.focus();
    s.added();
    assert.equal(s.doc.activeElement, s.reload);
  });
});

describe('reload() in a tab no worker serves', () => {
  // Changes on purpose in v1.7.1 (item 5): background work is waited for too, for 30 s at most.
  test('straight to the safe path, with no check and no other text: it waits for the user\'s work, then reloads; the buttons go meanwhile', async () => {
    const s = setup();
    s.prompt.outdated();
    const end = s.store.busy('save');
    let result = null;
    s.reload().click();
    s.prompt.reload().then((r) => { result = r; });
    await settle();
    assert.equal(s.text(), 'Reloading when your changes are saved…');
    assert.equal(s.buttons().length, 0);
    assert.deepEqual(s.reloads, []);
    end();
    assert.equal(await s.prompt.reload(), 'reloading'); // the same running promise
    assert.deepEqual(s.reloads, [1]);
    assert.equal(result, 'reloading');
    assert.equal(s.updates.checks, 0);
    assert.deepEqual(s.worker.calls, []);
    assert.deepEqual(s.steps, [UPDATE_WORDS.waiting]);
  });

  test('a call during a running one gets the same promise, and a page that is reloading takes no second press', async () => {
    const s = setup();
    s.prompt.outdated();
    const first = s.prompt.reload();
    assert.equal(s.prompt.reload(), first);
    assert.equal(await first, 'reloading');
    assert.equal(s.prompt.reload(), first);
    assert.deepEqual(s.reloads, [1]);
  });

  test('a verdict during the wait leaves the waiting text, one that was never read out too', async () => {
    const s = setup();
    s.prompt.outdated();
    s.store.busy('save');
    const toast = s.showToast();
    s.prompt.reload();
    toast.remove();
    s.prompt.outdated();
    assert.equal(s.text(), UPDATE_WORDS.waiting);
    assert.equal(s.buttons().length, 0);
  });

  test('the focus on a button moves to the element itself while it waits', () => {
    const s = setup();
    s.prompt.outdated();
    s.store.busy('save');
    s.reload().focus();
    s.reload().click();
    assert.equal(s.doc.activeElement, s.box);
    assert.equal(s.box.getAttribute('tabindex'), '-1');
  });

  test('offline at the press: nothing is waited for, the offline sentence with the buttons, until the next `different`', async () => {
    const s = setup();
    s.prompt.outdated();
    online = false;
    s.reload().focus();
    assert.equal(await s.prompt.reload(), 'offline');
    assert.deepEqual(s.store.idleCalls, []);
    assert.equal(s.text(), "This device is offline. Reload when it's connected again.");
    assert.equal(s.prompt.status(), s.text());
    assert.equal(s.buttons().length, 2);
    assert.equal(s.doc.activeElement, s.reload(), 'the pressed button keeps the focus');
    assert.equal(s.box.classList.contains('is-long'), true, 'the longer sentence is marked, for the room under it');
    online = true;
    s.prompt.outdated();
    assert.equal(s.text(), UPDATE_WORDS.available);
    assert.equal(s.prompt.status(), '');
    assert.equal(s.box.classList.contains('is-long'), false);
  });

  test('offline after the wait: no reload', async () => {
    const s = setup();
    s.prompt.outdated();
    const end = s.store.busy('export');
    const result = s.prompt.reload();
    online = false;
    end();
    assert.equal(await result, 'offline');
    assert.deepEqual(s.reloads, []);
    assert.equal(s.text(), UPDATE_WORDS.offline);
  });

  // Changes on purpose in v1.7.1 (item 5): a running Reload always shows its text, ✕ or not; until now the prompt stayed empty.
  test('from About after ✕, the prompt shows what it does and why it did not', async () => {
    const s = setup();
    s.prompt.outdated();
    s.later().click();
    online = false;
    assert.equal(await s.prompt.reload(), 'offline');
    assert.equal(s.text(), UPDATE_WORDS.offline);
    assert.equal(s.buttons().length, 2);
    s.updates.say('different');
    assert.equal(s.text(), UPDATE_WORDS.available, '✕\'s four hours are over with it');
    s.later().click();
    assert.equal(s.prompt.status(), '');
    online = true;
    const end = s.store.busy('save');
    const result = s.prompt.reload();
    assert.equal(s.text(), UPDATE_WORDS.waiting);
    end();
    assert.equal(await result, 'reloading');
  });
});

describe('reload() in a served tab', () => {
  const press = (setting = {}) => {
    const s = setup({ served: true });
    s.prompt.outdated();
    Object.assign(s.worker, setting);
    return s;
  };

  test('a check first, then what the worker says of that very answer; `Getting the new version…` meanwhile, without buttons', async () => {
    const s = press({ answer: new Promise(() => {}) });
    s.prompt.reload();
    assert.equal(s.text(), 'Getting the new version…');
    assert.equal(s.buttons().length, 0);
    await settle();
    assert.equal(s.updates.checks, 1);
    assert.deepEqual(s.worker.calls, [['ready', s.updates.state().last]]);
    assert.equal(s.text(), UPDATE_WORDS.getting, 'its own `different` changes nothing');
    assert.deepEqual(s.reloads, []);
  });

  for (const connected of [true, false]) {
    describe(connected ? 'online' : 'offline', () => {
      beforeEach(() => { online = connected; });

      test('`plain`: the safe path, no takeover', async () => {
        const s = press({ answer: 'plain' });
        assert.equal(await s.prompt.reload(), 'reloading');
        assert.deepEqual(s.worker.calls.map(([name]) => name), ['ready']);
        assert.deepEqual(s.reloads, [1]);
        assert.deepEqual(s.steps, [UPDATE_WORDS.getting, UPDATE_WORDS.waiting]);
      });

      test('`waiting`: the takeover, then the safe path', async () => {
        let over;
        const s = press({ answer: 'waiting', over: new Promise((resolve) => { over = resolve; }) });
        const result = s.prompt.reload();
        await settle();
        assert.deepEqual(s.worker.calls.map(([name]) => name), ['ready', 'takeOver']);
        assert.deepEqual(s.reloads, [], 'not before it is active');
        over(true);
        assert.equal(await result, 'reloading');
      });

      for (const [name, setting] of [['`failed`', { answer: 'failed' }], ['a takeover that fails', { answer: 'waiting', over: false }]]) {
        test(`${name}: no reload; the prompt says so with its buttons, until the next \`different\``, async () => {
          const s = press(setting);
          assert.equal(await s.prompt.reload(), connected ? 'failed' : 'offline');
          await settle();
          assert.deepEqual(s.reloads, []);
          assert.equal(s.text(), connected ? "The new version couldn't be downloaded. The app will keep trying." : UPDATE_WORDS.offline);
          assert.equal(s.prompt.status(), s.text());
          assert.equal(s.box.classList.contains('is-long'), true);
          assert.equal(s.buttons().length, 2);
          s.updates.say('same');
          s.updates.say('failed');
          assert.notEqual(s.text(), UPDATE_WORDS.available);
          s.updates.say('different');
          assert.equal(s.text(), UPDATE_WORDS.available);
          s.worker.answer = 'plain';
          assert.equal(await s.prompt.reload(), 'reloading', 'and it works afterwards');
        });
      }
    });
  }

  test('a tab whose worker went meanwhile and that is offline then: offline, no reload', async () => {
    const s = press({ answer: 'plain' });
    const end = s.store.busy('save');
    const result = s.prompt.reload();
    await settle();
    s.worker.isServed = false;
    online = false;
    end();
    assert.equal(await result, 'offline');
    assert.deepEqual(s.reloads, []);
  });
});

describe('the safe path', () => {
  /** Has the page been reloaded, once everything that can run has? */
  const reloaded = async (s) => {
    await settle();
    return s.reloads.length;
  };

  test('the text says what it waits for, and follows it', async () => {
    const s = setup();
    s.prompt.outdated();
    const ends = Object.fromEntries(['save', 'export', 'restore', 'import'].map((kind) => [kind, s.store.busy(kind)]));
    s.prompt.reload();
    for (const [kind, text] of [
      ['import', 'Reloading when the import is finished…'], ['restore', 'Reloading when the restore is finished…'],
      ['export', 'Reloading when the export is finished…'], ['save', 'Reloading when your changes are saved…'],
    ]) {
      await settle();
      assert.equal(s.text(), text);
      assert.equal(s.prompt.status(), text);
      ends[kind]();
    }
    assert.equal(await reloaded(s), 1);
    assert.deepEqual(s.steps, [UPDATE_WORDS.waitingImport, UPDATE_WORDS.waitingRestore, UPDATE_WORDS.waitingExport, UPDATE_WORDS.waiting]);
  });

  test('once the import is over the text no longer names it, though a dialog still holds', async () => {
    const s = setup();
    const end = s.store.busy('import');
    s.prompt.reload();
    s.openDialog();
    await settle();
    end();
    await settle();
    assert.equal(s.text(), 'Update ready');
    assert.equal(s.prompt.status(), 'Update ready');
  });

  // Review U22-1: nothing is being saved, so the text does not say so; and it is not the dialog line's own sentence, which would be read out twice.
  test('while only a dialog holds, or only a held toast, the text says no more than that the update is ready', async () => {
    for (const hold of [(s) => s.openDialog(), (s) => s.showToast({ error: true }), (s) => s.showToast({ action: true })]) {
      const s = setup();
      const held = hold(s);
      s.prompt.taken();
      assert.equal(await reloaded(s), 0);
      assert.equal(s.prompt.status(), 'Update ready');
      assert.equal(s.text(), 'Update ready');
      assert.deepEqual(s.steps, ['Update ready'], 'never "when your changes are saved"');
      held.remove();
      assert.equal(await reloaded(s), 1);
      assert.deepEqual(s.steps, ['Update ready'], 'and not again once it is gone');
    }
  });

  test('a save begun from the holding dialog is named, and the toast after it is not a save', async () => {
    const s = setup();
    const dialog = s.openDialog();
    s.prompt.taken();
    await settle();
    const end = s.store.busy('save');
    dialog.remove();
    await settle();
    assert.equal(s.prompt.status(), UPDATE_WORDS.waiting);
    const toast = s.showToast({ action: true });
    end();
    assert.equal(await reloaded(s), 0);
    assert.equal(s.prompt.status(), 'Update ready');
    toast.remove();
    assert.equal(await reloaded(s), 1);
  });

  test('the user\'s work is waited for without limit; background work for 30 s at most, over the whole path', async () => {
    assert.equal(HOLD_MS, 30_000);
    for (const kind of ['save', 'import', 'restore', 'export']) {
      const s = setup();
      const end = s.store.busy(kind);
      s.prompt.reload();
      await settle();
      mock.timers.tick(HOLD_MS * 100);
      assert.equal(await reloaded(s), 0, kind);
      end();
      assert.equal(await reloaded(s), 1, kind);
    }
    const s = setup();
    s.store.busy('background');
    s.prompt.reload();
    await settle();
    mock.timers.tick(20_000);
    await settle();
    const end = s.store.busy('save'); // begun during that wait: it starts over
    mock.timers.tick(9_999);
    assert.equal(await reloaded(s), 0);
    mock.timers.tick(1);
    assert.equal(await reloaded(s), 0, 'the save still holds');
    mock.timers.tick(HOLD_MS);
    end();
    assert.equal(await reloaded(s), 1, 'and no second 30 s for the background');
  });

  test('background work that ends in time ends the wait', async () => {
    const s = setup();
    const end = s.store.busy('background');
    s.prompt.reload();
    assert.equal(await reloaded(s), 0);
    end();
    assert.equal(await reloaded(s), 1);
  });

  // An export opens its question or its warning in a continuation of its own, some microtasks after `store.idle` has resolved.
  test('a dialog that opens a few microtasks after the work ends holds it', async () => {
    const s = setup();
    const end = s.store.busy('export');
    let dialog;
    const { idle } = s.store;
    s.store.idle = (options) => {
      const done = idle.call(s.store, options);
      if (options.kinds.includes('export')) {
        done.then(async () => {
          for (let i = 0; i < 10; i++) await null;
          dialog = s.openDialog();
        });
      }
      return done;
    };
    s.prompt.reload();
    await settle();
    end();
    assert.equal(await reloaded(s), 0);
    dialog.remove();
    assert.equal(await reloaded(s), 1);
  });

  // Changes on purpose in v1.7.1 (item 5): until now an opened dialog ended the Reload with 'dialog'.
  test('a dialog opened during the wait: the page reloads when it closes, not before', async () => {
    const s = setup();
    s.prompt.outdated();
    const end = s.store.busy('save');
    const result = s.prompt.reload();
    const dialog = s.openDialog();
    end();
    assert.equal(await reloaded(s), 0);
    mock.timers.tick(HOLD_MS * 100);
    assert.equal(await reloaded(s), 0);
    dialog.remove();
    assert.equal(await result, 'reloading');
    assert.deepEqual(s.reloads, [1]);
  });

  test('a save begun by the closing dialog is waited for', async () => {
    const s = setup();
    const dialog = (s.prompt.taken(), s.openDialog());
    assert.equal(await reloaded(s), 0);
    dialog.remove();
    const end = s.store.busy('save'); // in the same step, as a confirm's caller does
    assert.equal(await reloaded(s), 0);
    end();
    assert.equal(await reloaded(s), 1);
  });

  test('a busy dialog that closes for a moment and opens again still holds', async () => {
    const s = setup();
    const dialog = s.openDialog();
    dialog.open = false; // dialogs.js opens it again in a later task
    s.prompt.taken();
    assert.equal(await reloaded(s), 0);
    dialog.open = true;
    dialog.remove();
    assert.equal(await reloaded(s), 1);
  });

  describe('the "Update ready" line', () => {
    test('last in the dialog, a status that goes in empty and gets its text a task later, once; it goes with the dialog', async () => {
      const s = setup();
      const dialog = s.openDialog();
      const seen = [];
      const insert = dialog.insertBefore.bind(dialog);
      // Sampled after the current task's microtasks: a text set in the same task, microtasks included, is not read out.
      dialog.insertBefore = (node, ref) => { insert(node, ref); queueMicrotask(() => seen.push(node.textContent)); };
      s.prompt.taken();
      await settle();
      assert.deepEqual(seen, ['']);
      assert.deepEqual(s.notes(), [[dialog.id, 'Update ready — reloads when you close this']]);
      const note = dialog.children.at(-1);
      assert.equal(note.tagName, 'P');
      assert.equal(note.getAttribute('role'), 'status');
      s.list.setAttribute('x', '1'); // any change of the page
      await settle();
      assert.equal(s.notes().length, 1);
      assert.equal(dialog.children.at(-1), note);
      dialog.remove();
      assert.equal(await reloaded(s), 1);
      assert.deepEqual(s.notes(), []);
    });

    test('a second dialog over the first gets its own; the first keeps its own and holds on', async () => {
      const s = setup();
      const first = s.openDialog();
      s.prompt.taken();
      await settle();
      const second = s.openDialog();
      await settle();
      assert.deepEqual(s.notes().map(([id]) => id), [first.id, second.id]);
      second.remove();
      assert.equal(await reloaded(s), 0);
      assert.deepEqual(s.notes().map(([id]) => id), [first.id]);
      first.remove();
      assert.equal(await reloaded(s), 1);
    });

    test('with two open at the start only the top one has it; the lower one when it is the top', async () => {
      const s = setup();
      const first = s.openDialog();
      const second = s.openDialog();
      s.prompt.taken();
      await settle();
      assert.deepEqual(s.notes().map(([id]) => id), [second.id]);
      second.remove();
      await settle();
      assert.deepEqual(s.notes().map(([id]) => id), [first.id]);
    });

    test('not while the work or the download still runs: the update is not ready', async () => {
      const s = setup({ served: true });
      s.prompt.outdated();
      let answer;
      s.worker.answer = new Promise((resolve) => { answer = resolve; });
      const end = s.store.busy('save');
      s.prompt.reload();
      s.openDialog();
      await settle();
      assert.deepEqual(s.notes(), []);
      answer('plain');
      await settle();
      assert.deepEqual(s.notes(), []);
      end();
      await settle();
      assert.equal(s.notes().length, 1);
    });
  });

  describe('a dialog that was there at the press', () => {
    const settings = async (setting = {}) => {
      const s = setup({ served: true });
      s.prompt.outdated();
      const dialog = s.openDialog();
      let answer;
      s.worker.answer = new Promise((resolve) => { answer = resolve; });
      Object.assign(s.worker, setting);
      const result = s.prompt.reload();
      await settle();
      return { ...s, dialog, input: dialog.children[0], answer, result };
    };

    test('unused, it does not hold: the page reloads under it', async () => {
      const s = await settings();
      s.answer('plain');
      assert.equal(await reloaded(s), 1);
      assert.deepEqual(s.notes(), []);
    });

    for (const [type, props] of [['input', {}], ['change', {}], ['pointerdown', {}], ['keydown', { key: 'a' }], ['keydown', { key: 'Enter' }]]) {
      test(`used during the download (${type}${props.key === undefined ? '' : ` ${props.key}`}): it gets the line, and the page reloads when it closes`, async () => {
        const s = await settings();
        s.use(s.input, type, props);
        s.answer('plain');
        assert.equal(await reloaded(s), 0);
        assert.deepEqual(s.notes().map(([id]) => id), [s.dialog.id]);
        s.dialog.remove();
        assert.equal(await reloaded(s), 1);
      });
    }

    test('Tab, a modifier alone, About\'s own Reload, and a use outside it are no use of it', async () => {
      const s = await settings();
      const about = s.doc.createElement('div');
      about.className = 'about-update';
      const reload = s.doc.createElement('button');
      about.append(reload);
      s.dialog.append(about);
      for (const key of ['Tab', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta']) s.use(s.input, 'keydown', { key });
      s.use(reload, 'pointerdown');
      s.use(reload, 'keydown', { key: 'Enter' });
      s.use(s.button, 'pointerdown');
      s.use(s.doc, 'keydown', { key: 'a' }); // the document has no closest()
      s.answer('plain');
      assert.equal(await reloaded(s), 1);
    });

    test('used, and Reload pressed in it again: it is exempt again, its line goes, and the page reloads', async () => {
      const s = await settings();
      s.use(s.input);
      s.answer('plain');
      assert.equal(await reloaded(s), 0);
      assert.equal(s.notes().length, 1);
      assert.equal(s.prompt.reload(), s.result);
      assert.equal(await reloaded(s), 1);
      assert.deepEqual(s.notes(), []);
      assert.deepEqual(s.reloads, [1]);
    });

    test('used while a toast holds the reload: it holds next', async () => {
      const s = await settings();
      const toast = s.showToast({ host: s.dialog, action: true });
      s.answer('plain');
      await settle();
      s.use(s.input);
      toast.remove();
      assert.equal(await reloaded(s), 0);
      assert.equal(s.notes().length, 1);
    });

    test('a dialog opened from it, or later, holds', async () => {
      const s = await settings();
      const confirm = s.openDialog();
      s.answer('plain');
      assert.equal(await reloaded(s), 0);
      assert.deepEqual(s.notes().map(([id]) => id), [confirm.id]);
      confirm.remove();
      assert.equal(await reloaded(s), 1);
    });

    test('is not remembered at the next press', async () => {
      const s = await settings();
      s.answer('failed');
      assert.equal(await s.result, 'failed');
      s.dialog.remove();
      s.worker.answer = 'plain';
      s.prompt.reload();
      s.doc.body.append(s.dialog);
      assert.equal(await reloaded(s), 0);
    });
  });

  describe('a toast', () => {
    test('with an Undo after the closing dialog holds; its Undo lands first', async () => {
      const s = setup();
      const dialog = s.openDialog();
      s.prompt.taken();
      await settle();
      const saved = s.store.busy('save'); // the confirmed delete
      dialog.remove();
      await settle();
      saved();
      const toast = s.showToast({ action: true });
      assert.equal(await reloaded(s), 0);
      const undone = s.store.busy('save'); // Undo: its write begins, then the toast goes
      toast.remove();
      assert.equal(await reloaded(s), 0);
      undone();
      assert.equal(await reloaded(s), 1);
    });

    test('of an error holds, a plain one does not', async () => {
      const s = setup();
      const toast = s.showToast({ error: true });
      s.prompt.taken();
      assert.equal(await reloaded(s), 0);
      toast.remove();
      assert.equal(await reloaded(s), 1);
      const plain = setup();
      plain.showToast();
      plain.prompt.taken();
      assert.equal(await reloaded(plain), 1);
    });

    test('kept by a pointer over it: 30 s at most, over all toasts of the path', async () => {
      const s = setup();
      const first = s.showToast({ action: true });
      s.prompt.taken();
      await settle();
      mock.timers.tick(20_000);
      first.remove();
      s.showToast({ error: true }); // replaced by another
      assert.equal(await reloaded(s), 0);
      mock.timers.tick(9_999);
      assert.equal(await reloaded(s), 0);
      mock.timers.tick(1);
      assert.equal(await reloaded(s), 1);
    });
  });
});

describe('taken(): another build was taken for this tab', () => {
  test('the store is marked first, then the safe path runs without a press; no worker is asked', async () => {
    const log = [];
    const s = setup({ log, served: true });
    const append = s.box.insertBefore.bind(s.box);
    s.box.insertBefore = (node, ref) => { log.push('page'); append(node, ref); };
    s.prompt.taken();
    assert.equal(log[0], 'mark');
    assert.equal(s.store.outdated, true);
    await settle();
    assert.deepEqual(s.reloads, [1]);
    assert.equal(s.updates.checks, 0);
    assert.deepEqual(s.worker.calls, []);
  });

  test('nobody pressed: a dialog that is open holds, used or not; Reload pressed in it lets it go', async () => {
    const s = setup();
    s.openDialog();
    s.prompt.taken();
    await settle();
    assert.deepEqual(s.reloads, []);
    s.prompt.reload();
    await settle();
    assert.deepEqual(s.reloads, [1]);
  });

  test('after ✕, with an import running: the text shows all the same', async () => {
    const s = setup({ served: true });
    s.prompt.outdated();
    s.later().click();
    s.store.busy('import');
    s.prompt.taken();
    assert.equal(s.text(), 'Reloading when the import is finished…');
    assert.equal(s.buttons().length, 0);
  });

  for (const [name, setting] of [['`failed`', { answer: 'failed' }], ['a takeover that fails', { answer: 'waiting', over: false }]]) {
    test(`during a Reload that then ends in ${name}: one reload, and no failure is shown`, async () => {
      const s = setup({ served: true });
      s.prompt.outdated();
      let go;
      const gate = new Promise((resolve) => { go = resolve; });
      s.worker.answer = gate.then(() => setting.answer);
      s.worker.over = setting.over;
      const result = s.prompt.reload();
      await settle();
      s.prompt.taken();
      await settle();
      assert.deepEqual(s.reloads, [], 'remembered: the running one goes on');
      go();
      assert.equal(await result, 'reloading');
      await settle();
      assert.deepEqual(s.reloads, [1]);
      assert.deepEqual(s.steps, [UPDATE_WORDS.getting, UPDATE_WORDS.waiting]);
    });
  }

  test('twice, or during the safe path: one reload', async () => {
    const s = setup();
    const end = s.store.busy('save');
    s.prompt.taken();
    s.prompt.taken();
    s.prompt.reload();
    await settle();
    end();
    await settle();
    s.prompt.taken();
    await settle();
    assert.deepEqual(s.reloads, [1]);
  });

  test('in a tab no worker serves that is offline: it says so, and does not try for ever', async () => {
    const s = setup();
    const end = s.store.busy('save');
    s.prompt.taken();
    s.prompt.taken(); // remembered
    online = false;
    await settle();
    end();
    await settle();
    assert.deepEqual(s.reloads, []);
    assert.equal(s.text(), UPDATE_WORDS.offline);
    assert.equal(s.buttons().length, 2);
  });
});

// Review D22-1: the live-path 'foreign' notice (and its one-click Restore) is in the page's memory only, so a reload nobody pressed for would lose it unseen.
describe('an undismissed "older tab replaced your tasks" notice', () => {
  const reloaded = async (s) => {
    await settle();
    return s.reloads.length;
  };
  const held = (s) => {
    assert.equal(s.text(), UPDATE_WORDS.available);
    assert.equal(s.prompt.status(), '');
    assert.equal(s.buttons().length, 2, 'Reload and Later');
  };

  test('taken(): no reload, the ordinary prompt; a press then reloads', async () => {
    const s = setup();
    s.store.notices = ['foreign'];
    s.prompt.taken();
    assert.equal(await reloaded(s), 0);
    held(s);
    assert.equal(s.store.outdated, true);
    s.prompt.reload();
    assert.equal(await reloaded(s), 1);
  });

  test('without it, or with another notice only, taken() reloads', async () => {
    for (const notices of [[], ['write-failed', 'backup-failed']]) {
      const s = setup();
      s.store.notices = notices;
      s.prompt.taken();
      assert.equal(await reloaded(s), 1, notices.join());
    }
  });

  test('one that arrives during the wait counts too', async () => {
    const s = setup();
    const end = s.store.busy('save');
    s.prompt.taken();
    await settle();
    s.store.notices = ['foreign'];
    s.prompt.taken(); // remembered: no second run over the same notice
    end();
    assert.equal(await reloaded(s), 0);
    held(s);
    assert.deepEqual(s.steps, [UPDATE_WORDS.waiting, '']);
  });

  test('over a dialog it does not say that closing it reloads', async () => {
    const s = setup();
    s.store.notices = ['foreign'];
    s.openDialog();
    s.prompt.taken();
    assert.equal(await reloaded(s), 0);
    assert.deepEqual(s.notes(), []);
    held(s);
  });

  test('a press is never held by it: pressed, pressed during a taken() wait, and a take during a press that fails', async () => {
    const pressed = setup();
    pressed.store.notices = ['foreign'];
    pressed.prompt.reload();
    assert.equal(await reloaded(pressed), 1);

    const joined = setup();
    const end = joined.store.busy('save');
    joined.prompt.taken();
    await settle();
    joined.store.notices = ['foreign'];
    joined.prompt.reload();
    end();
    assert.equal(await reloaded(joined), 1);

    const failed = setup({ served: true });
    failed.store.notices = ['foreign'];
    let go;
    failed.worker.answer = new Promise((resolve) => { go = resolve; });
    failed.prompt.reload();
    await settle();
    failed.prompt.taken();
    go('failed');
    assert.equal(await reloaded(failed), 1);
  });
});

describe('reloadFromNotice()', () => {
  test('in a tab no worker serves: the plain reload, at once', async () => {
    const s = setup();
    assert.equal(await s.prompt.reloadFromNotice(), 'reloading');
    assert.deepEqual(s.reloads, [1]);
    assert.deepEqual(s.steps, []);
    assert.equal(s.store.outdated, false);
  });

  test('in a served tab that turns out outdated: as Reload, the text at the press', async () => {
    const s = setup({ served: true });
    s.worker.answer = 'waiting';
    const result = s.prompt.reloadFromNotice();
    assert.equal(s.text(), UPDATE_WORDS.getting);
    assert.equal(await result, 'reloading');
    assert.equal(s.updates.checks, 1);
    assert.deepEqual(s.worker.calls.map(([name]) => name), ['ready', 'takeOver']);
    assert.deepEqual(s.reloads, [1]);
  });

  test('in a served tab that is not outdated: no worker is asked, and the page reloads, but not over what came during the check', async () => {
    const s = setup({ served: true });
    s.updates.next = 'same';
    const result = s.prompt.reloadFromNotice();
    const dialog = s.openDialog();
    await settle();
    assert.deepEqual(s.reloads, []);
    dialog.remove();
    assert.equal(await result, 'reloading');
    assert.deepEqual(s.worker.calls, []);
    assert.equal(s.store.outdated, false);
  });

  test('after ✕, failing: the sentence shows with the buttons', async () => {
    const s = setup({ served: true });
    s.prompt.outdated();
    s.later().click();
    s.worker.answer = 'failed';
    assert.equal(await s.prompt.reloadFromNotice(), 'failed');
    assert.equal(s.text(), UPDATE_WORDS.notDownloaded);
    assert.equal(s.buttons().length, 2);
    s.later().click();
    assert.equal(s.prompt.status(), '', 'About goes back to its own line');
  });

  test('during a running Reload it is that one', async () => {
    const s = setup({ served: true });
    s.worker.answer = new Promise(() => {});
    const first = s.prompt.reload();
    assert.equal(s.prompt.reloadFromNotice(), first);
    await settle();
    assert.equal(s.updates.checks, 1);
  });
});

describe('the live region: read out once', () => {
  test('a clear page: polite at the show, off a second later', () => {
    const s = setup();
    s.prompt.outdated();
    assert.equal(s.live(), 'polite');
    mock.timers.tick(QUIET_MS - 1);
    assert.equal(s.live(), 'polite');
    mock.timers.tick(1);
    assert.equal(s.live(), 'off');
  });

  for (const [name, block] of [
    ['a toast', (s) => { const t = s.showToast(); return () => t.remove(); }],
    ['a dialog', (s) => { const d = s.openDialog(); return () => d.remove(); }],
    ['a hidden page', (s) => { s.doc.visibilityState = 'hidden'; return () => { s.doc.visibilityState = 'visible'; }; }],
  ]) {
    test(`with ${name} at the show it stays polite; the next verdict that finds the page clear says it again, then off`, () => {
      const s = setup();
      const unblock = block(s);
      s.prompt.outdated();
      mock.timers.tick(QUIET_MS * 2);
      assert.equal(s.live(), 'polite');
      let writes = s.doc.changes;
      s.prompt.outdated(); // still not clear: nothing is put in again
      assert.equal(s.doc.changes, writes);
      unblock();
      writes = s.doc.changes;
      s.prompt.outdated();
      assert.ok(s.doc.changes > writes, 'the text is put in again');
      assert.equal(s.live(), 'polite');
      mock.timers.tick(QUIET_MS);
      assert.equal(s.live(), 'off');
      writes = s.doc.changes;
      s.prompt.outdated();
      assert.equal(s.doc.changes, writes, 'and not a third time');
    });
  }

  test('a changed text is polite again', async () => {
    const s = setup();
    s.prompt.outdated();
    mock.timers.tick(QUIET_MS);
    online = false;
    await s.prompt.reload();
    assert.equal(s.live(), 'polite');
    mock.timers.tick(QUIET_MS);
    assert.equal(s.live(), 'off');
  });
});

describe('checks that keep failing', () => {
  const fail = (s, n) => { for (let i = 0; i < n; i++) s.updates.say('failed'); };

  test('the third failure in a row is said once, for ACTION_TOAST_MS; a fourth is not', () => {
    const s = setup();
    assert.equal(FAILURES_SAID, 3);
    fail(s, 2);
    assert.deepEqual(s.said, []);
    fail(s, 1);
    assert.deepEqual(s.said, [{ text: "Couldn't check for updates. The app will keep trying; see Settings › About.", timeoutMs: ACTION_TOAST_MS }]);
    fail(s, 3);
    s.updates.say('same');
    fail(s, 3);
    assert.equal(s.said.length, 1, 'once per page');
  });

  test('a success between starts the count again; offline does not count and does not reset', () => {
    const s = setup();
    fail(s, 2);
    s.updates.say('same');
    fail(s, 2);
    assert.deepEqual(s.said, []);
    const t = setup();
    fail(t, 2);
    t.updates.say('offline');
    t.updates.say('offline');
    assert.deepEqual(t.said, []);
    fail(t, 1);
    assert.equal(t.said.length, 1);
  });

  for (const [name, block] of [
    ['a toast shows', (s) => { const t = s.showToast(); return () => t.remove(); }],
    ['a dialog is open', (s) => { const d = s.openDialog(); return () => d.remove(); }],
    ['the page is hidden', (s) => { s.doc.visibilityState = 'hidden'; return () => { s.doc.visibilityState = 'visible'; }; }],
  ]) {
    test(`held back while ${name}; said at the next failed check after`, () => {
      const s = setup();
      const unblock = block(s);
      fail(s, 4);
      assert.deepEqual(s.said, []);
      unblock();
      assert.deepEqual(s.said, [], 'it waits for a check');
      fail(s, 1);
      assert.equal(s.said.length, 1);
    });
  }

  test('not in an outdated tab', () => {
    const s = setup();
    s.prompt.outdated();
    fail(s, 5);
    assert.deepEqual(s.said, []);
  });

  test('dispose() ends the subscription and the quiet timer', () => {
    const s = setup();
    s.prompt.outdated();
    s.prompt.dispose();
    assert.equal(s.updates.listeners.size, 1, 'main.js\' own stays');
    assert.equal([...s.listeners.values()].flat().length, 0);
    mock.timers.tick(QUIET_MS);
    assert.equal(s.live(), 'polite');
  });
});

describe('updateText', () => {
  const at = new Date(2026, 11, 24, 14, 3).getTime();
  const state = (verdict) => ({ last: verdict === null ? null : { at, verdict }, failures: 0 });
  const when = backupWhen(at);

  test('every verdict, and before any check', () => {
    assert.equal(when, 'Dec 24, 2026, 14:03');
    assert.equal(updateText(state(null), false), 'Not checked for updates yet.');
    assert.equal(updateText(state('same'), false), `Up to date. Last check: ${when}.`);
    assert.equal(updateText(state('failed'), false), `The last check for updates failed: ${when}.`);
    assert.equal(updateText(state('offline'), false), `This device was offline at the last check for updates: ${when}.`);
    assert.equal(updateText(state('different'), false), `A new version is available. Last check: ${when}.`);
  });

  test('outdated, whatever the last verdict', () => {
    for (const verdict of ['same', 'different', 'failed', 'offline']) {
      assert.equal(updateText(state(verdict), true), `A new version is available. Last check: ${when}.`, verdict);
    }
    assert.equal(updateText(state(null), true), 'A new version is available.');
  });
});

describe('arguments', () => {
  test('a wrong argument is a TypeError naming it', () => {
    const p = page();
    const good = { updates: fakeUpdates(), store: fakeStore(), worker: fakeWorker(), reloadPage: () => {} };
    assert.throws(() => createUpdatePrompt(null, good), /createUpdatePrompt: doc/);
    assert.throws(() => createUpdatePrompt(p.doc), /createUpdatePrompt: options/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, updates: {} }), /createUpdatePrompt: updates/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, store: {} }), /createUpdatePrompt: store/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, worker: { ready: () => {} } }), /createUpdatePrompt: worker/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, updates: { ...good.updates, check: undefined } }), /createUpdatePrompt: updates/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, reloadPage: null }), /createUpdatePrompt: reloadPage/);
    p.box.remove();
    assert.throws(() => createUpdatePrompt(p.doc, good), /createUpdatePrompt: the page has no #update-prompt/);
  });
});
