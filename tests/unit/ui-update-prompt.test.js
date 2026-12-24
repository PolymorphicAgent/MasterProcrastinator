// src/ui/update-prompt.js (v1.7.0, the brief's item 5), in Node over the fake DOM (tests/helpers/fake-ui-dom.js, live), with a fake store, a fake update
// check and mocked timers: `outdated()` marking the store before the page, the prompt shown once, ✕ and the four hours, Reload (twice, over a pending
// save, with its look at dialogs and at offline), the focus after ✕ and while it waits, the third failed check, the live region, and every `updateText`.
// What CSS does (hidden under a toast, under a dialog's backdrop, the room for it) is newapp-css.test.js' and updates.spec.js'.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the page touched before
// `markOutdated`, the prompt drawn again at each verdict, ✕ for good, ✕ forgotten at once, a second `reloadPage`, background work waited for, no look for
// a new dialog, the look before the export's own dialog can open, any dialog refusing the reload, no offline look (at the press, after the wait), the focus lost to the body after ✕, while waiting, under a toast or after a dialog from the prompt closes over one, a focus that scrolls the page, the
// failure toast early, twice, over a toast or a dialog, in a hidden or outdated tab, and the region turned off when the page was not clear.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import {
  FAILURES_SAID, LATER_MS, QUIET_MS, UPDATE_WORDS, createUpdatePrompt, updateText,
} from '../../src/ui/update-prompt.js';
import { ACTION_TOAST_MS } from '../../src/ui/toasts.js';
import { backupWhen } from '../../src/ui/data-model.js';

const navigatorOf = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
let online;
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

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
  const dialogs = [];
  doc.querySelectorAll = (selector) => {
    assert.equal(selector, 'dialog[open]');
    return dialogs.filter((d) => d.open);
  };
  const openDialog = () => {
    const d = el('dialog', `d${dialogs.length}`);
    d.open = true;
    dialogs.push(d);
    return d;
  };
  return { doc, app, button, list, calendar, toasts, box, openDialog };
}

/** A fake store: `markOutdated`, `state().outdated`, and `idle` over a set of pending kinds (`busy(kind)` returns its end). */
function fakeStore(log = []) {
  const pending = new Map();
  const waiters = [];
  const store = {
    outdated: false,
    idleCalls: [],
    markOutdated() { log.push('mark'); store.outdated = true; },
    state: () => ({ outdated: store.outdated }),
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

/** A fake update check: `say(verdict)` moves the state and calls the listeners, as updates.js does. */
function fakeUpdates() {
  const listeners = new Set();
  let last = null;
  let failures = 0;
  return {
    listeners,
    state: () => ({ last, failures }),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    say(verdict) {
      if (verdict === 'failed') failures += 1;
      else if (verdict !== 'offline') failures = 0;
      last = { at: Date.now(), verdict };
      for (const fn of [...listeners]) fn({ last, failures });
    },
  };
}

function setup({ log = [] } = {}) {
  const p = page();
  const store = fakeStore(log);
  const updates = fakeUpdates();
  const reloads = [];
  const toasts = [];
  const prompt = createUpdatePrompt(p.doc, {
    updates, store, reloadPage: () => reloads.push(1), toast: (doc, options) => toasts.push(options),
  });
  const buttons = () => p.box.byTag('button');
  const reload = () => buttons().find((b) => b.textContent === UPDATE_WORDS.reload) ?? null;
  const later = () => buttons().find((b) => b.getAttribute('aria-label') === UPDATE_WORDS.later) ?? null;
  const text = () => p.box.byClass('update-text')[0]?.textContent ?? '';
  const live = () => p.box.getAttribute('aria-live');
  return { ...p, store, updates, reloads, said: toasts, prompt, buttons, reload, later, text, live };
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
      observe(target, options) { assert.deepEqual(options, { childList: true }); this.target = target; }
      disconnect() { this.target = null; }
    }
    const p = page();
    p.doc.defaultView.MutationObserver = Observer;
    const prompt = createUpdatePrompt(p.doc, { updates: fakeUpdates(), store: fakeStore(), reloadPage: () => {} });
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

describe('reload()', () => {
  test('waits for the user\'s work only, then reloads; the buttons go and the text says it waits', async () => {
    const s = setup();
    s.prompt.outdated();
    const end = s.store.busy('save');
    s.store.busy('background'); // never ends
    let result = null;
    s.reload().click();
    s.prompt.reload().then((r) => { result = r; });
    await settle();
    assert.equal(s.text(), 'Reloading when your changes are saved…');
    assert.equal(s.buttons().length, 0);
    assert.deepEqual(s.reloads, []);
    assert.deepEqual(s.store.idleCalls, [['save', 'import', 'restore', 'export']]);
    end();
    assert.equal(await s.prompt.reload(), 'reloading'); // the same running promise
    assert.deepEqual(s.reloads, [1]);
    assert.equal(result, 'reloading');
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
    s.store.busy('import');
    const toast = s.doc.createElement('div');
    s.toasts.append(toast);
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

  test('a dialog opened during the wait: no reload, the first text and its buttons again, and it works afterwards', async () => {
    const s = setup();
    s.prompt.outdated();
    const end = s.store.busy('save');
    const result = s.prompt.reload();
    const dialog = s.openDialog();
    end();
    assert.equal(await result, 'dialog');
    assert.deepEqual(s.reloads, []);
    assert.equal(s.text(), UPDATE_WORDS.available);
    assert.equal(s.buttons().length, 2);
    dialog.open = false;
    assert.equal(await s.prompt.reload(), 'reloading');
    assert.deepEqual(s.reloads, [1]);
  });

  // An export opens its question or its warning in a continuation of its own, some microtasks after `store.idle` has resolved.
  test('a dialog that opens a few microtasks after the work ends stops it: \'dialog\', no reload', async () => {
    const s = setup();
    s.prompt.outdated();
    s.store.idle = () => {
      const done = Promise.resolve();
      done.then(async () => {
        for (let i = 0; i < 10; i++) await null;
        s.openDialog();
      });
      return done;
    };
    assert.equal(await s.prompt.reload(), 'dialog');
    assert.deepEqual(s.reloads, []);
    assert.equal(s.text(), UPDATE_WORDS.available);
  });

  test('a dialog open at the press (Settings, from About) does not stop it', async () => {
    const s = setup();
    s.prompt.outdated();
    s.openDialog();
    const end = s.store.busy('save');
    const result = s.prompt.reload();
    end();
    assert.equal(await result, 'reloading');
    assert.deepEqual(s.reloads, [1]);
  });

  test('pressed again in a dialog opened during the wait (Settings, About\'s Reload): that dialog does not stop it, a later one still does', async () => {
    const s = setup();
    s.prompt.outdated();
    let end = s.store.busy('save');
    const first = s.prompt.reload(); // the prompt's press: no dialog
    s.openDialog();
    const second = s.prompt.reload();
    assert.equal(second, first);
    end();
    assert.equal(await second, 'reloading');
    assert.deepEqual(s.reloads, [1]);

    const t = setup();
    t.prompt.outdated();
    end = t.store.busy('save');
    t.prompt.reload();
    t.openDialog();
    const again = t.prompt.reload();
    t.openDialog();
    end();
    assert.equal(await again, 'dialog');
    assert.deepEqual(t.reloads, []);
  });

  test('a dialog noted at a press that was refused is not remembered at the next', async () => {
    const s = setup();
    s.prompt.outdated();
    const dialog = s.openDialog();
    online = false;
    assert.equal(await s.prompt.reload(), 'offline'); // noted, then refused
    online = true;
    dialog.open = false;
    const end = s.store.busy('save');
    const result = s.prompt.reload();
    dialog.open = true;
    end();
    assert.equal(await result, 'dialog');
  });

  test('offline at the press: nothing is waited for, the offline sentence with the buttons, until the next `different`', async () => {
    const s = setup();
    s.prompt.outdated();
    online = false;
    s.reload().focus();
    assert.equal(await s.prompt.reload(), 'offline');
    assert.deepEqual(s.store.idleCalls, []);
    assert.equal(s.text(), "This device is offline. Reload when it's connected again.");
    assert.equal(s.buttons().length, 2);
    assert.equal(s.doc.activeElement, s.reload(), 'the pressed button keeps the focus');
    assert.equal(s.box.classList.contains('is-offline'), true, 'the longer sentence is marked, for the room under it');
    online = true;
    s.prompt.outdated();
    assert.equal(s.text(), UPDATE_WORDS.available);
    assert.equal(s.box.classList.contains('is-offline'), false);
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

  test('from About after ✕, the prompt stays empty', async () => {
    const s = setup();
    s.prompt.outdated();
    s.later().click();
    online = false;
    assert.equal(await s.prompt.reload(), 'offline');
    assert.equal(s.box.nodes.length, 0);
    online = true;
    assert.equal(await s.prompt.reload(), 'reloading');
    assert.equal(s.box.nodes.length, 0);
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
    ['a toast', (s) => { const t = s.doc.createElement('div'); s.toasts.append(t); return () => t.remove(); }],
    ['a dialog', (s) => { const d = s.openDialog(); return () => { d.open = false; }; }],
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
    ['a toast shows', (s) => { const x = s.doc.createElement('div'); s.toasts.append(x); return () => x.remove(); }],
    ['a dialog is open', (s) => { const d = s.openDialog(); return () => { d.open = false; }; }],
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
    assert.equal(s.updates.listeners.size, 0);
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
    const good = { updates: fakeUpdates(), store: fakeStore(), reloadPage: () => {} };
    assert.throws(() => createUpdatePrompt(null, good), /createUpdatePrompt: doc/);
    assert.throws(() => createUpdatePrompt(p.doc), /createUpdatePrompt: options/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, updates: {} }), /createUpdatePrompt: updates/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, store: {} }), /createUpdatePrompt: store/);
    assert.throws(() => createUpdatePrompt(p.doc, { ...good, reloadPage: null }), /createUpdatePrompt: reloadPage/);
    p.box.remove();
    assert.throws(() => createUpdatePrompt(p.doc, good), /createUpdatePrompt: the page has no #update-prompt/);
  });
});
