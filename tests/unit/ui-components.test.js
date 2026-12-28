// Unit tests of the new app's components (v1.3.2, brief items 13 to 16, 20): src/ui/{dialogs,toasts,menus,select}.js in Node, no browser.
//
//   - the pure steps `trapStep` and `menuStep` over a table of cases (both wraps, the -1 starts, counts 0 and 1, Home and End, a bad key), and
//     `trapAround` (v2.0.0, U24-1) over nodes that answer `compareDocumentPosition` (both sides, both wraps, the empty list, a bad argument);
//   - `createToastTimer` under mock.timers (the end, a pause, the time left on resume, stop, Infinity, once);
//   - every component's argument checks (a TypeError that names the function and the field and never holds a value; a planted 'SECRET' value
//     never appears in a message), with the fake document the brief spells out: { defaultView: { Node: class {}, Element: class {} } };
//   - importing each module in Node succeeds (no `document` or `window` at top level).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `menuStep` skipping an item
// (ArrowDown from 0 giving 2: the table fails), the timer's `resume` restarting from `ms` instead of the time left (the "time left" case
// fails), and no upper bound on `ms` (the 2 ** 31 case fails). v1.3.6 (swatch items of `openMenu`, item 7): a swatch with `role="menuitem"`,
// every swatch in its own row, a disabled swatch that still activates, `onSelect` called with the color, `applyUserColor` not called, and a
// swatch check that lets a name through. v1.4.2 (Part 3a, `openMenu`'s `label` and the hint's `aria-label`; shown once in a scratch copy): the item's
// `aria-label` dropped, `label` ignored for the anchor's name, the `label` type check dropped.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { DISMISS, confirmDialog, openDialog, topDialog, trapAround, trapStep } from '../../src/ui/dialogs.js';
import { ACTION_TOAST_MS, MAX_TIMER_MS, TOAST_MS, createToastTimer, isTextEntry, setErrorAction, showToast } from '../../src/ui/toasts.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { closeMenu, isMenuOpen, menuStep, openMenu } from '../../src/ui/menus.js';
import { createSelect } from '../../src/ui/select.js';

const fakeDoc = () => ({ defaultView: { Node: class {}, Element: class {} } });
const SECRET = 'SECRET';

/** The message of the TypeError `fn` throws; fails when it throws nothing or another kind. */
function problem(fn) {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof TypeError, `expected a TypeError, got ${e?.name}: ${e?.message}`);
    return e.message;
  }
  assert.fail('expected a TypeError');
  return '';
}

describe('importing the components in Node', () => {
  test('each module loads (no document or window at top level) and exports its functions', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    for (const f of [openDialog, confirmDialog, topDialog, trapStep, showToast, createToastTimer, openMenu, closeMenu, isMenuOpen, menuStep, createSelect]) {
      assert.equal(typeof f, 'function');
    }
    assert.equal(DISMISS, 'dismiss');
    assert.equal(TOAST_MS, 3200);
    assert.equal(ACTION_TOAST_MS, 6000);
    assert.equal(MAX_TIMER_MS, 2 ** 31 - 1);
    assert.equal(topDialog(), null);
  });
});

describe('trapStep', () => {
  test('forward and back, wrapping both ways, and the -1 starts', () => {
    const table = [
      // count, index, shift, expected
      [3, 0, false, 1], [3, 1, false, 2], [3, 2, false, 0], [3, -1, false, 0],
      [3, 2, true, 1], [3, 1, true, 0], [3, 0, true, 2], [3, -1, true, 2],
      [1, 0, false, 0], [1, 0, true, 0], [1, -1, false, 0], [1, -1, true, 0],
      [0, -1, false, -1], [0, -1, true, -1], [0, 0, false, -1],
    ];
    for (const [count, index, shift, want] of table) assert.equal(trapStep(count, index, shift), want, `${count} ${index} ${shift}`);
  });

  test('a bad count or index is a TypeError naming trapStep', () => {
    assert.match(problem(() => trapStep(-1, 0, false)), /trapStep: count/);
    assert.match(problem(() => trapStep(1.5, 0, false)), /trapStep: count/);
    assert.match(problem(() => trapStep(2, -2, false)), /trapStep: index/);
    assert.match(problem(() => trapStep(2, 'x', false)), /trapStep: index/);
  });
});

describe('trapAround (v2.0.0, U24-1): a focused element that is no candidate', () => {
  // nodes of one document, told apart by their place: `compareDocumentPosition` answers 4 (following) or 2 (preceding)
  const node = (at) => ({ at, compareDocumentPosition: (other) => (other.at > at ? 4 : 2) });
  const list = [node(10), node(30), node(50)];

  test('Tab takes the first candidate after it, Shift+Tab the last before it, wrapping at the ends', () => {
    const table = [
      // where the focus is, shift, expected
      [20, false, 1], [20, true, 0], [40, false, 2], [40, true, 1],
      [5, false, 0], [5, true, 2], // before every candidate: Shift+Tab wraps to the last
      [60, false, 0], [60, true, 2], // after every candidate: Tab wraps to the first
    ];
    for (const [at, shift, want] of table) assert.equal(trapAround(list, node(at), shift), want, `${at} ${shift}`);
    assert.equal(trapAround([], node(1), false), -1);
    assert.equal(trapAround([], node(1), true), -1);
  });

  test('a bad argument is a TypeError naming trapAround', () => {
    assert.match(problem(() => trapAround('x', node(1), false)), /trapAround: list/);
    for (const bad of [null, undefined, {}, 'SECRET']) assert.match(problem(() => trapAround(list, bad, false)), /trapAround: active/);
  });
});

describe('menuStep', () => {
  test('each key over a table: wrap both ways, -1 starts, counts 0 and 1, Home and End', () => {
    const table = [
      ['ArrowDown', 4, 0, 1], ['ArrowDown', 4, 1, 2], ['ArrowDown', 4, 2, 3], ['ArrowDown', 4, 3, 0], ['ArrowDown', 4, -1, 0],
      ['ArrowUp', 4, 3, 2], ['ArrowUp', 4, 2, 1], ['ArrowUp', 4, 1, 0], ['ArrowUp', 4, 0, 3], ['ArrowUp', 4, -1, 3],
      ['Home', 4, 2, 0], ['Home', 4, -1, 0], ['End', 4, 1, 3], ['End', 4, -1, 3],
      ['ArrowDown', 1, 0, 0], ['ArrowUp', 1, 0, 0], ['Home', 1, 0, 0], ['End', 1, 0, 0], ['ArrowDown', 1, -1, 0],
      ['ArrowDown', 0, -1, -1], ['ArrowUp', 0, -1, -1], ['Home', 0, -1, -1], ['End', 0, -1, -1],
    ];
    for (const [key, count, index, want] of table) assert.equal(menuStep(count, index, key), want, `${key} ${count} ${index}`);
  });

  test('an unknown key, a bad count and a bad index are a TypeError naming menuStep', () => {
    assert.match(problem(() => menuStep(3, 0, 'PageDown')), /menuStep: key/);
    assert.match(problem(() => menuStep(3, 0, undefined)), /menuStep: key/);
    assert.match(problem(() => menuStep(-1, 0, 'Home')), /menuStep: count/);
    assert.match(problem(() => menuStep(3, -5, 'Home')), /menuStep: index/);
  });
});

describe('isTextEntry: where Ctrl+Z is the control\'s own (FX6-1)', () => {
  test('a checkbox, radio, button and the like leave the key to the toast; a text field keeps it', () => {
    const input = (type) => ({ tagName: 'INPUT', type, isContentEditable: false });
    for (const type of ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden']) {
      assert.equal(isTextEntry(input(type)), false, type);
    }
    for (const type of ['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'datetime-local', 'month', 'time', 'week', 'TEXT']) {
      assert.equal(isTextEntry(input(type)), true, type);
    }
    assert.equal(isTextEntry({ tagName: 'INPUT' }), true, 'an untyped input is a text field');
    assert.equal(isTextEntry({ tagName: 'INPUT', type: '' }), true);
    assert.equal(isTextEntry({ tagName: 'TEXTAREA' }), true);
    assert.equal(isTextEntry({ tagName: 'SELECT' }), true);
    assert.equal(isTextEntry({ tagName: 'DIV', isContentEditable: true }), true);
    for (const other of [{ tagName: 'BUTTON' }, { tagName: 'A' }, { tagName: 'BODY' }, {}, null, undefined, 'INPUT', 5]) {
      assert.equal(isTextEntry(other), false, String(other?.tagName ?? other));
    }
  });
});

describe('createToastTimer under mock.timers', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  test('ends after ms, once', () => {
    let ends = 0;
    const t = createToastTimer({ ms: 3000, onEnd: () => { ends++; } });
    mock.timers.tick(2999);
    assert.equal(ends, 0);
    assert.equal(t.remaining(), 1);
    mock.timers.tick(1);
    assert.equal(ends, 1);
    assert.equal(t.remaining(), 0);
    mock.timers.tick(10_000);
    assert.equal(ends, 1);
  });

  test('paused at 1000 ms for 10 000 ms it has not ended; resumed, it ends after the time left', () => {
    let ends = 0;
    const t = createToastTimer({ ms: 3000, onEnd: () => { ends++; } });
    mock.timers.tick(1000);
    t.pause();
    assert.equal(t.remaining(), 2000);
    mock.timers.tick(10_000);
    assert.equal(ends, 0);
    assert.equal(t.remaining(), 2000);
    t.resume();
    mock.timers.tick(1999);
    assert.equal(ends, 0);
    mock.timers.tick(1);
    assert.equal(ends, 1);
  });

  test('pause and resume are idempotent', () => {
    let ends = 0;
    const t = createToastTimer({ ms: 1000, onEnd: () => { ends++; } });
    t.resume();
    mock.timers.tick(400);
    t.pause();
    t.pause();
    mock.timers.tick(5000);
    t.resume();
    t.resume();
    mock.timers.tick(599);
    assert.equal(ends, 0);
    mock.timers.tick(1);
    assert.equal(ends, 1);
  });

  test('stop prevents the end, at once and after a pause', () => {
    let ends = 0;
    const a = createToastTimer({ ms: 1000, onEnd: () => { ends++; } });
    a.stop();
    mock.timers.tick(5000);
    const b = createToastTimer({ ms: 1000, onEnd: () => { ends++; } });
    b.pause();
    b.stop();
    b.resume();
    mock.timers.tick(5000);
    assert.equal(ends, 0);
  });

  test('Infinity never ends and arms no timer', () => {
    let ends = 0;
    const t = createToastTimer({ ms: Infinity, onEnd: () => { ends++; } });
    mock.timers.tick(2 ** 40);
    assert.equal(ends, 0);
    assert.equal(t.remaining(), Infinity);
    t.pause();
    t.resume();
    mock.timers.tick(2 ** 40);
    assert.equal(ends, 0);
  });

  test('the largest honoured delay is accepted; ms 0, -1, 2 ** 31, NaN and a string are a TypeError naming ms', () => {
    const t = createToastTimer({ ms: MAX_TIMER_MS, onEnd: () => {} });
    t.stop();
    for (const ms of [0, -1, 2 ** 31, MAX_TIMER_MS + 1, Number.NaN, -Infinity, '3000', undefined, null]) {
      assert.match(problem(() => createToastTimer({ ms, onEnd: () => {} })), /createToastTimer: ms/, String(ms));
    }
    assert.match(problem(() => createToastTimer({ ms: 1000 })), /createToastTimer: onEnd/);
  });
});

describe('setErrorAction: an action for an error toast that has none (v1.9.0)', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
  /** The toasts of the test: closed before the timers are reset, since a stale handle cleared later breaks the next mock's queue. */
  const shown = [];
  afterEach(() => {
    for (const toast of shown.splice(0)) toast.close();
    setErrorAction(null);
    mock.timers.reset();
  });
  const show = (p, options) => {
    const toast = showToast(p.doc, options);
    shown.push(toast);
    return toast;
  };

  function page() {
    const w = createFakeUiDom({ live: true });
    const host = w.doc.createElement('div');
    host.id = 'toasts';
    const control = w.doc.createElement('button');
    w.doc.body.append(control, host);
    control.focus();
    return { doc: w.doc, control, host };
  }
  const buttons = (t) => t.element.byTag('button').map((b) => b.textContent);
  /** A hook that records its calls and offers "Report this"; `ran` counts the presses. */
  function hook(answer) {
    const seen = { calls: [], ran: 0 };
    setErrorAction((text, opener) => {
      seen.calls.push({ text, opener });
      return answer === undefined ? { label: 'Report this', run: () => { seen.ran += 1; } } : answer;
    });
    return seen;
  }
  /** The toast is still there just before `ms` and gone at it. */
  async function lasts(t, ms) {
    let reason = null;
    t.closed.then((r) => { reason = r; });
    mock.timers.tick(ms - 1);
    await Promise.resolve();
    assert.equal(reason, null, `still shown at ${ms - 1} ms`);
    mock.timers.tick(1);
    await Promise.resolve();
    assert.equal(reason, 'timeout', `gone at ${ms} ms`);
  }

  test('with no hook, and after null, an error toast has no button and stays 3.2 s', async () => {
    const p = page();
    const plain = show(p, { text: 'no', kind: 'error' });
    assert.deepEqual(buttons(plain), []);
    await lasts(plain, TOAST_MS);
    const seen = hook();
    setErrorAction(null);
    assert.deepEqual(buttons(show(p, { text: 'no', kind: 'error' })), []);
    assert.equal(seen.calls.length, 0);
  });

  test('an error toast without an action gets the hook\'s: asked once with the text and the focused element, 6 s, run at a press', async () => {
    const p = page();
    const seen = hook();
    const toast = show(p, { text: 'The thing failed.', kind: 'error' });
    assert.deepEqual(seen.calls.map((c) => c.text), ['The thing failed.']);
    assert.equal(seen.calls[0].opener, p.control);
    assert.deepEqual(buttons(toast), ['Report this']);
    assert.equal(toast.element.byClass('toast-text')[0].textContent, 'The thing failed.');
    assert.equal(toast.element.byTag('button')[0].getAttribute('aria-keyshortcuts'), null, 'no key of its own');
    await lasts(toast, ACTION_TOAST_MS);
    const pressed = show(p, { text: 'again', kind: 'error' });
    let reason = null;
    pressed.closed.then((r) => { reason = r; });
    pressed.element.byTag('button')[0].click();
    await Promise.resolve();
    assert.equal(seen.ran, 1);
    assert.equal(reason, 'action');
  });

  test('the opener is read after a replaced toast has given the focus back', () => {
    const p = page();
    const seen = hook();
    const first = show(p, { text: 'one', kind: 'error' });
    first.element.byTag('button')[0].focus();
    show(p, { text: 'two', kind: 'error' });
    assert.equal(seen.calls[1].opener, p.control);
  });

  test('a toast with its own action keeps it, an info toast gets none: the hook is not asked', () => {
    const p = page();
    const seen = hook();
    assert.deepEqual(buttons(show(p, { text: 'a', kind: 'error', action: { label: 'Open Settings', run() {} } })), ['Open Settings']);
    assert.deepEqual(buttons(show(p, { text: 'b' })), []);
    assert.deepEqual(buttons(show(p, { text: 'c', kind: 'info' })), []);
    assert.equal(seen.calls.length, 0);
  });

  test('a hook that answers null offers none, and the toast stays 3.2 s; a given timeoutMs wins', async () => {
    const p = page();
    hook(null);
    const none = show(p, { text: 'x', kind: 'error' });
    assert.deepEqual(buttons(none), []);
    await lasts(none, TOAST_MS);
    hook();
    await lasts(show(p, { text: 'x', kind: 'error', timeoutMs: 900 }), 900);
  });

  test('setErrorAction takes a function or null; a bad timeoutMs still throws before the DOM is used', () => {
    for (const bad of [undefined, 'SECRET', 5, {}]) {
      assert.equal(problem(() => setErrorAction(bad)), 'setErrorAction: fn must be a function or null', String(bad));
    }
    for (const timeoutMs of [null, 0, -1, Number.NaN]) {
      assert.match(problem(() => showToast(fakeDoc(), { text: 'x', kind: 'error', timeoutMs })), /showToast: timeoutMs/, String(timeoutMs));
    }
  });
});

describe('the components check their arguments before the first DOM access', () => {
  const doc = fakeDoc();
  const ok = { title: 't' };

  test('a doc that is not a document is a TypeError naming doc', () => {
    for (const bad of [undefined, null, 'doc', {}, { defaultView: null }, { defaultView: 'w' }]) {
      assert.match(problem(() => openDialog(bad, ok)), /openDialog: doc/);
      assert.match(problem(() => confirmDialog(bad, { title: 't', text: 'x' })), /confirmDialog: doc/);
      assert.match(problem(() => showToast(bad, { text: 'x' })), /showToast: doc/);
      assert.match(problem(() => openMenu(bad, {}, [])), /openMenu: doc/);
      assert.match(problem(() => createSelect(bad, {})), /createSelect: doc/);
    }
  });

  test('openDialog: title, content, actions, note, onAction, flags, initialFocus and className', () => {
    assert.match(problem(() => openDialog(doc, {})), /openDialog: title/);
    assert.match(problem(() => openDialog(doc, { title: 5 })), /openDialog: title/);
    assert.match(problem(() => openDialog(doc, { title: '' })), /openDialog: title/);
    assert.match(problem(() => openDialog(doc, { title: 't', content: 5 })), /openDialog: content/);
    assert.match(problem(() => openDialog(doc, { title: 't', content: ['ok', {}] })), /openDialog: content\[1\]/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: 'x' })), /openDialog: actions/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 5, value: 'a' }] })), /openDialog: actions\[0\]\.label/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 'a', value: '' }] })), /openDialog: actions\[0\]\.value/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 'a', value: 'dismiss' }] })), /openDialog: actions\[0\]\.value/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 'a', value: 'x' }, { label: 'b', value: 'x' }] })), /openDialog: actions\[1\]\.value must be unique/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 'a', value: 'x', kind: 'huge' }] })), /openDialog: actions\[0\]\.kind/);
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 'a', value: 'x', closes: 'no' }] })), /openDialog: actions\[0\]\.closes/);
    assert.match(problem(() => openDialog(doc, { title: 't', note: 5 })), /openDialog: note/);
    assert.match(problem(() => openDialog(doc, { title: 't', onAction: 'x' })), /openDialog: onAction/);
    assert.match(problem(() => openDialog(doc, { title: 't', closeButton: 'yes' })), /openDialog: closeButton/);
    assert.match(problem(() => openDialog(doc, { title: 't', dismissible: 1 })), /openDialog: dismissible/);
    assert.match(problem(() => openDialog(doc, { title: 't', initialFocus: 'nope' })), /openDialog: initialFocus/);
    assert.match(problem(() => openDialog(doc, { title: 't', className: 'Bad Class' })), /openDialog: className/);
    assert.match(problem(() => openDialog(doc, { title: 't', className: 5 })), /openDialog: className/);
  });

  test('a closes: false action without onAction is a TypeError', () => {
    assert.match(problem(() => openDialog(doc, { title: 't', actions: [{ label: 'Export', value: 'export', closes: false }] })), /openDialog: onAction is required/);
  });

  test('confirmDialog: title, text, labels, danger and initialFocus', () => {
    assert.match(problem(() => confirmDialog(doc, { text: 'x' })), /confirmDialog: title/);
    assert.match(problem(() => confirmDialog(doc, { title: 't' })), /confirmDialog: text/);
    assert.match(problem(() => confirmDialog(doc, { title: 't', text: 'x', confirmLabel: 5 })), /confirmDialog: confirmLabel/);
    assert.match(problem(() => confirmDialog(doc, { title: 't', text: 'x', cancelLabel: 5 })), /confirmDialog: cancelLabel/);
    assert.match(problem(() => confirmDialog(doc, { title: 't', text: 'x', danger: 'yes' })), /confirmDialog: danger/);
    assert.match(problem(() => confirmDialog(doc, { title: 't', text: 'x', initialFocus: 'first' })), /confirmDialog: initialFocus/);
  });

  test('showToast: text, action, kind and timeoutMs', () => {
    assert.match(problem(() => showToast(doc, {})), /showToast: text/);
    assert.match(problem(() => showToast(doc, { text: 5 })), /showToast: text/);
    assert.match(problem(() => showToast(doc, { text: 'x', action: 'Undo' })), /showToast: action must/);
    assert.match(problem(() => showToast(doc, { text: 'x', action: { label: 5, run() {} } })), /showToast: action\.label/);
    assert.match(problem(() => showToast(doc, { text: 'x', action: { label: 'Undo' } })), /showToast: action\.run/);
    assert.match(problem(() => showToast(doc, { text: 'x', action: { label: 'Undo', run() {}, undo: 'yes' } })), /showToast: action\.undo/);
    assert.match(problem(() => showToast(doc, { text: 'x', kind: 'loud' })), /showToast: kind/);
    for (const timeoutMs of [0, -1, 2 ** 31, Number.NaN, '5', null]) {
      assert.match(problem(() => showToast(doc, { text: 'x', timeoutMs })), /showToast: timeoutMs/, String(timeoutMs));
    }
  });

  test('openMenu: a non-element anchor, items, focus and onClose', () => {
    for (const anchor of [{}, null, undefined, 'a', { ownerDocument: doc }]) {
      assert.match(problem(() => openMenu(doc, anchor, [])), /openMenu: anchor/);
    }
    class El extends doc.defaultView.Element {}
    const anchor = Object.assign(new El(), { ownerDocument: doc });
    assert.match(problem(() => openMenu(doc, anchor, 'x')), /openMenu: items/);
    assert.match(problem(() => openMenu(doc, anchor, [5])), /openMenu: items\[0\]/);
    assert.match(problem(() => openMenu(doc, anchor, [{ heading: 5 }])), /openMenu: items\[0\]\.heading/);
    assert.match(problem(() => openMenu(doc, anchor, [{ label: 5, onSelect() {} }])), /openMenu: items\[0\]\.label/);
    assert.match(problem(() => openMenu(doc, anchor, [{ label: 'a' }])), /openMenu: items\[0\]\.onSelect/);
    assert.match(problem(() => openMenu(doc, anchor, ['-', { label: 'a', onSelect() {}, hint: 5 }])), /openMenu: items\[1\]\.hint/);
    assert.match(problem(() => openMenu(doc, anchor, [{ label: 'a', onSelect() {}, reason: 5 }])), /openMenu: items\[0\]\.reason/);
    for (const flag of ['disabled', 'danger', 'checked']) {
      assert.match(problem(() => openMenu(doc, anchor, [{ label: 'a', onSelect() {}, [flag]: 'yes' }])), new RegExp(`openMenu: items\\[0\\]\\.${flag}`));
    }
    // A swatch item (v1.3.6): the swatch is a stored color, the rest is checked as for the other kinds
    const sw = { swatch: '#7c3aed', label: 'Purple', onSelect() {} };
    for (const bad of [undefined, '', '#abcd', '#aabbccdd', 'red', 'rgb(1,2,3)', '#fff;background:red', 5, null]) {
      assert.match(problem(() => openMenu(doc, anchor, ['-', { ...sw, swatch: bad }])), /openMenu: items\[1\]\.swatch must be a color/, String(bad));
    }
    assert.match(problem(() => openMenu(doc, anchor, [{ ...sw, label: 5 }])), /openMenu: items\[0\]\.label/);
    assert.match(problem(() => openMenu(doc, anchor, [{ swatch: '#fff', label: 'x' }])), /openMenu: items\[0\]\.onSelect/);
    assert.match(problem(() => openMenu(doc, anchor, [{ ...sw, reason: 5 }])), /openMenu: items\[0\]\.reason/);
    for (const flag of ['disabled', 'checked']) {
      assert.match(problem(() => openMenu(doc, anchor, [{ ...sw, [flag]: 'yes' }])), new RegExp(`openMenu: items\\[0\\]\\.${flag}`));
    }
    assert.match(problem(() => openMenu(doc, anchor, [], { focus: 'middle' })), /openMenu: focus/);
    assert.match(problem(() => openMenu(doc, anchor, [], { onClose: 5 })), /openMenu: onClose/);
    // v1.4.2: the menu's label is a string, and the message never holds the value
    for (const label of [5, null, {}, ['x'], true]) assert.match(problem(() => openMenu(doc, anchor, [], { label })), /openMenu: label must be a string/);
  });

  test('createSelect: options, value, the name (exactly one of label and labelledBy), id and onChange', () => {
    const o = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];
    assert.match(problem(() => createSelect(doc, { label: 'x' })), /createSelect: options/);
    assert.match(problem(() => createSelect(doc, { options: [], label: 'x' })), /createSelect: options/);
    assert.match(problem(() => createSelect(doc, { options: [5], label: 'x' })), /createSelect: options\[0\]/);
    assert.match(problem(() => createSelect(doc, { options: [{ value: 5, label: 'A' }], label: 'x' })), /createSelect: options\[0\]\.value/);
    assert.match(problem(() => createSelect(doc, { options: [{ value: 'a', label: 5 }], label: 'x' })), /createSelect: options\[0\]\.label/);
    assert.match(problem(() => createSelect(doc, { options: [{ value: 'a', label: 'A', disabled: 'x' }], label: 'x' })), /createSelect: options\[0\]\.disabled/);
    assert.match(problem(() => createSelect(doc, { options: [o[0], o[0]], label: 'x' })), /createSelect: options\[1\]\.value must be unique/);
    assert.match(problem(() => createSelect(doc, { options: o, value: 'c', label: 'x' })), /createSelect: value/);
    assert.match(problem(() => createSelect(doc, { options: o })), /createSelect: exactly one of label or labelledBy/);
    assert.match(problem(() => createSelect(doc, { options: o, label: 'x', labelledBy: 'y' })), /createSelect: exactly one of label or labelledBy/);
    assert.match(problem(() => createSelect(doc, { options: o, label: '' })), /createSelect: label/);
    assert.match(problem(() => createSelect(doc, { options: o, label: 5 })), /createSelect: label/);
    assert.match(problem(() => createSelect(doc, { options: o, labelledBy: '' })), /createSelect: labelledBy/);
    assert.match(problem(() => createSelect(doc, { options: o, label: 'x', id: 5 })), /createSelect: id/);
    assert.match(problem(() => createSelect(doc, { options: o, label: 'x', onChange: 'f' })), /createSelect: onChange/);
  });

  test('createSelect: a labelledBy that names no element of the page is a TypeError (checked after the type checks)', () => {
    const withLookup = { defaultView: doc.defaultView, getElementById: () => null };
    const o = [{ value: 'a', label: 'A' }];
    assert.match(problem(() => createSelect(withLookup, { options: o, labelledBy: 'nothing' })), /createSelect: labelledBy names no element/);
    // A type error comes first: the lookup is never reached for it.
    assert.match(problem(() => createSelect(doc, { options: o, labelledBy: 5 })), /createSelect: labelledBy must be a non-empty string/);
  });

  test('a planted value SECRET never appears in a message', () => {
    class El extends doc.defaultView.Element {}
    const anchor = Object.assign(new El(), { ownerDocument: doc });
    const o = [{ value: SECRET, label: SECRET }];
    const attempts = [
      () => openDialog(doc, { title: 't', actions: [{ label: SECRET, value: SECRET }, { label: SECRET, value: SECRET }] }),
      () => openDialog(doc, { title: 't', actions: [{ label: SECRET, value: SECRET, kind: SECRET }] }),
      () => openDialog(doc, { title: 't', initialFocus: SECRET }),
      () => openDialog(doc, { title: 't', className: SECRET }),
      () => openDialog(doc, { title: 't', note: { toString: () => SECRET } }),
      () => confirmDialog(doc, { title: 't', text: 'x', initialFocus: SECRET }),
      () => showToast(doc, { text: 'x', kind: SECRET }),
      () => showToast(doc, { text: 'x', timeoutMs: SECRET }),
      () => openMenu(doc, anchor, [{ label: SECRET }]),
      () => openMenu(doc, anchor, [{ heading: { toString: () => SECRET } }]),
      () => openMenu(doc, anchor, [{ swatch: SECRET, label: 'x', onSelect() {} }]),
      () => openMenu(doc, anchor, [{ swatch: { toString: () => SECRET }, label: 'x', onSelect() {} }]),
      () => openMenu(doc, anchor, [], { focus: SECRET }),
      () => openMenu(doc, anchor, [], { label: { toString: () => SECRET } }),
      () => createSelect(doc, { options: [o[0], o[0]], label: SECRET }),
      () => createSelect(doc, { options: o, value: `${SECRET}!`, label: SECRET }),
      () => createSelect(doc, { options: o, label: SECRET, labelledBy: SECRET }),
      () => createToastTimer({ ms: SECRET, onEnd() {} }),
      () => menuStep(3, 0, SECRET),
    ];
    for (const attempt of attempts) assert.doesNotMatch(problem(attempt), new RegExp(SECRET));
  });
});

// ---------- swatch items of openMenu (v1.3.6, item 7), over a fake document that holds what the menu builds ----------

class MenuEl {
  constructor(doc, tag) {
    this.ownerDocument = doc;
    this.tag = tag;
    this.nodes = [];
    this.attrs = new Map();
    this.listeners = new Map();
    this.props = new Map();
    this.className = '';
    this.id = '';
    this.title = '';
    this.hidden = false;
    this.type = '';
    this.tabIndex = 0;
    this.parent = null;
    this.text = null;
    this.style = {
      setProperty: (name, value) => { this.props.set(name, value); },
      removeProperty: (name) => { this.props.delete(name); },
    };
  }

  get children() { return this.nodes.filter((n) => n instanceof MenuEl); }
  get textContent() { return this.text !== null ? this.text : this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join(''); }
  set textContent(v) { this.text = String(v); this.nodes = []; }
  get offsetWidth() { return 100; }
  get offsetHeight() { return 100; }
  get isConnected() { return this.ownerDocument.body.contains(this); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  getBoundingClientRect() { return { left: 10, top: 10, right: 40, bottom: 40, width: 30, height: 30 }; }
  closest() { return null; }
  append(...items) {
    for (const it of items) {
      if (typeof it !== 'string' && it instanceof MenuEl) { it.remove(); it.parent = this; }
      this.nodes.push(it);
    }
  }
  remove() {
    if (this.parent === null) return;
    this.parent.nodes.splice(this.parent.nodes.indexOf(this), 1);
    this.parent = null;
  }
  contains(other) { for (let n = other; n; n = n.parent) if (n === this) return true; return false; }
  addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  removeEventListener(type, fn) { this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn)); }
  focus() { this.ownerDocument.activeElement = this; }
  fire(type, event = {}) {
    const ev = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...event };
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
    return ev;
  }
  all(pred, out = []) {
    for (const n of this.children) { if (pred(n)) out.push(n); n.all(pred, out); }
    return out;
  }
}

function menuWorld() {
  const win = { Element: MenuEl, innerWidth: 1000, innerHeight: 800, addEventListener() {}, removeEventListener() {} };
  const doc = { defaultView: win, activeElement: null, addEventListener() {}, removeEventListener() {} };
  doc.createElement = (tag) => new MenuEl(doc, tag);
  doc.createTextNode = (text) => String(text);
  doc.body = new MenuEl(doc, 'body');
  const anchor = new MenuEl(doc, 'button');
  anchor.setAttribute('aria-label', 'More actions');
  doc.body.append(anchor);
  return { doc, win, anchor };
}

const COLORS = [['Purple', '#7c3aed'], ['Mint', '#6ee7b7'], ['Blue', '#60a5fa']];
const swatchItems = (picked, checked = null) => COLORS.map(([label, swatch]) => ({
  swatch, label, checked: checked === swatch, onSelect: (...args) => picked.push([label, args.length]),
}));
const buttonsOf = (menu) => menu.all((n) => n.tag === 'button');

describe('openMenu: the label option and the hint (v1.4.2)', () => {
  test('label is the menu\'s aria-label; absent, the anchor\'s own as before', () => {
    const { doc, anchor } = menuWorld();
    const a = openMenu(doc, anchor, [{ label: 'x', onSelect() {} }], { label: 'Swap “Bravo” with…' });
    assert.equal(a.element.getAttribute('aria-label'), 'Swap “Bravo” with…');
    a.close();
    const b = openMenu(doc, anchor, [{ label: 'x', onSelect() {} }]);
    assert.equal(b.element.getAttribute('aria-label'), 'More actions');
    b.close();
    const c = openMenu(doc, anchor, [{ label: 'x', onSelect() {} }], { label: '' });
    assert.equal(c.element.getAttribute('aria-label'), '', 'an empty string is a label too (only absent falls back)');
    c.close();
  });

  test('an item with a hint has the aria-label "label hint" with one space; an item without has none; the spans stay', () => {
    const { doc, anchor } = menuWorld();
    const m = openMenu(doc, anchor, [
      { label: 'Bravo', hint: '#2', onSelect() {} },
      { label: 'Yankee', hint: '#3 · event', onSelect() {}, disabled: true, reason: 'why' },
      { label: 'Plain', onSelect() {} },
    ]);
    const [bravo, yankee, plain] = buttonsOf(m.element);
    assert.equal(bravo.getAttribute('aria-label'), 'Bravo #2');
    assert.equal(yankee.getAttribute('aria-label'), 'Yankee #3 · event');
    assert.equal(plain.hasAttribute('aria-label'), false);
    assert.deepEqual(bravo.children.map((c) => [c.className, c.textContent]), [['', 'Bravo'], ['hint', '#2']]);
    m.close();
  });
});

// v2.0.0 (R2-13-1; shown red with `preventScroll` after a pick only): the focus goes back to the anchor on five of the reasons, with a scroll on two.
describe('openMenu: the focus goes back to the anchor', () => {
  test('it scrolls to the anchor after Escape and Tab only; a pick, a resize and a scroll close leave the page where it is', () => {
    const cases = [
      ['select', false, ({ element }) => buttonsOf(element)[0].fire('click')],
      ['escape', true, ({ element }) => element.fire('keydown', { key: 'Escape' })],
      ['tab', true, ({ element }) => element.fire('keydown', { key: 'Tab' })],
      ['resize', false, (m, on) => on.resize()],
      ['scroll', false, (m, on, doc) => on.scroll({ target: doc.body })], // the body holds the anchor
    ];
    for (const [reason, scrolls, act] of cases) {
      const { doc, win, anchor } = menuWorld();
      const on = {};
      win.addEventListener = (type, fn) => { on[type] = fn; };
      doc.addEventListener = (type, fn) => { on[type] = fn; };
      const focused = [];
      anchor.focus = (options) => { focused.push(options); doc.activeElement = anchor; };
      const closes = [];
      const m = openMenu(doc, anchor, [{ label: 'x', onSelect() {} }], { onClose: (r) => closes.push(r) });
      act(m, on, doc);
      assert.deepEqual(closes, [reason]);
      assert.deepEqual(focused, [{ preventScroll: !scrolls }], reason);
    }
  });
});

describe('openMenu: swatch items', () => {
  test('a heading, three swatches, a separator and Delete: one group holding one .sws row of menuitemradio buttons', () => {
    const { doc, anchor } = menuWorld();
    const picked = [];
    const m = openMenu(doc, anchor, [{ heading: 'Set color…' }, ...swatchItems(picked, '#6ee7b7'), '-', { label: 'Delete', danger: true, onSelect() {} }]);
    const menu = m.element;
    assert.deepEqual(menu.children.map((c) => c.tag), ['div', 'hr', 'button']);
    const group = menu.children[0];
    assert.equal(group.getAttribute('role'), 'group');
    assert.deepEqual(group.children.map((c) => c.className), ['lbl', 'sws']);
    const row = group.children[1];
    assert.equal(row.getAttribute('role'), 'none');
    assert.equal(row.children.length, 3);
    const [purple, mint, blue] = row.children;
    for (const b of row.children) {
      assert.equal(b.tag, 'button');
      assert.equal(b.getAttribute('role'), 'menuitemradio');
      assert.equal(b.type, 'button');
      assert.equal(b.tabIndex, -1);
    }
    assert.deepEqual(row.children.map((b) => b.getAttribute('aria-label')), ['Purple', 'Mint', 'Blue']);
    assert.deepEqual(row.children.map((b) => b.getAttribute('aria-checked')), ['false', 'true', 'false']);
    assert.equal(purple.props.get('--c'), '#7c3aed');
    assert.equal(purple.props.get('--on-c'), '#ffffff');
    assert.equal(mint.props.get('--c'), '#6ee7b7');
    assert.equal(mint.props.get('--on-c'), '#000000');
    assert.equal(blue.props.get('--c'), '#60a5fa');
    // the mark: aria-hidden, a check, hidden unless checked
    const marks = row.children.map((b) => b.children[0]);
    assert.ok(marks.every((x) => x.getAttribute('aria-hidden') === 'true' && x.textContent === '✓'));
    assert.deepEqual(marks.map((x) => x.className), ['sw-mark off', 'sw-mark', 'sw-mark off']);
    m.close();
  });

  test('swatch items with no heading sit in a row directly under the menu; a separator or another item ends a row', () => {
    const { doc, anchor } = menuWorld();
    const picked = [];
    const sw = swatchItems(picked);
    const m = openMenu(doc, anchor, [sw[0], sw[1], '-', sw[2], { label: 'Between', onSelect() {} }, sw[0], sw[1]]);
    assert.deepEqual(m.element.children.map((c) => c.className || c.tag), ['sws', 'hr', 'sws', 'button', 'sws']);
    assert.deepEqual(m.element.children.filter((c) => c.className === 'sws').map((r) => r.children.length), [2, 1, 2]);
    m.close();
  });

  test('a checked undefined swatch has aria-checked false, and an item that is not a swatch has no swatch role or row', () => {
    const { doc, anchor } = menuWorld();
    const m = openMenu(doc, anchor, [{ swatch: '#f59e0b', label: 'Amber', onSelect() {} }, { label: 'Plain', onSelect() {} }, { label: 'Tick', checked: true, onSelect() {} }]);
    const [amber, plain, tick] = buttonsOf(m.element);
    assert.equal(amber.getAttribute('aria-checked'), 'false');
    assert.equal(plain.getAttribute('role'), 'menuitem');
    assert.equal(plain.getAttribute('aria-checked'), null);
    assert.equal(plain.props.has('--c'), false);
    assert.equal(tick.getAttribute('role'), 'menuitemcheckbox');
    m.close();
  });

  test('Arrow, Home and End go through swatches and the other items in the one DOM order, wrapping', () => {
    const { doc, anchor } = menuWorld();
    const picked = [];
    const m = openMenu(doc, anchor, [{ label: 'Duplicate', onSelect() {} }, { heading: 'Set color…' }, ...swatchItems(picked), '-', { label: 'Delete', onSelect() {} }]);
    const all = buttonsOf(m.element);
    assert.equal(all.length, 5);
    assert.equal(doc.activeElement, all[0]);
    const key = (k) => m.element.fire('keydown', { key: k });
    const seen = [];
    for (let i = 0; i < 5; i++) { key('ArrowDown'); seen.push(all.indexOf(doc.activeElement)); }
    assert.deepEqual(seen, [1, 2, 3, 4, 0]);
    key('End');
    assert.equal(all.indexOf(doc.activeElement), 4);
    key('ArrowUp');
    assert.equal(all.indexOf(doc.activeElement), 3);
    key('Home');
    assert.equal(all.indexOf(doc.activeElement), 0);
    key('ArrowUp');
    assert.equal(all.indexOf(doc.activeElement), 4, 'wraps up from the first to the last');
    m.close();
  });

  test('a click, Enter and Space call onSelect with no argument and close the menu; the color is the caller\'s closure', () => {
    for (const how of ['click', 'Enter', 'Space']) {
      const { doc, anchor } = menuWorld();
      const picked = [];
      const closes = [];
      const m = openMenu(doc, anchor, swatchItems(picked), { onClose: (r) => closes.push(r) });
      const mint = buttonsOf(m.element)[1];
      if (how === 'click') mint.fire('click');
      else {
        mint.focus();
        if (how === 'Enter') m.element.fire('keydown', { key: 'Enter' });
        else {
          m.element.fire('keydown', { key: ' ' });
          m.element.fire('keyup', { key: ' ' });
        }
      }
      assert.deepEqual(picked, [['Mint', 0]], how);
      assert.deepEqual(closes, ['select'], how);
      assert.equal(doc.body.contains(m.element), false);
    }
  });

  test('a disabled swatch takes the focus, carries its reason as title and description, and refuses activation with the menu open', () => {
    const { doc, anchor } = menuWorld();
    const picked = [];
    const closes = [];
    const items = [
      { swatch: '#7c3aed', label: 'Purple', disabled: true, reason: 'Not now', onSelect: () => picked.push('purple') },
      { swatch: '#6ee7b7', label: 'Mint', disabled: true, onSelect: () => picked.push('mint') },
    ];
    const m = openMenu(doc, anchor, items, { onClose: (r) => closes.push(r) });
    const [purple, mint] = buttonsOf(m.element);
    assert.equal(purple.getAttribute('aria-disabled'), 'true');
    assert.equal(purple.title, 'Not now');
    const describedBy = purple.getAttribute('aria-describedby');
    const reason = m.element.all((n) => n.id === describedBy)[0];
    assert.equal(reason.textContent, 'Not now');
    assert.equal(reason.hidden, true);
    assert.equal(reason.parent, m.element, 'the reason node sits outside the buttons');
    assert.equal(mint.getAttribute('aria-describedby'), null);
    assert.equal(doc.activeElement, purple, 'a disabled swatch takes the focus');
    purple.fire('click');
    m.element.fire('keydown', { key: 'Enter' });
    m.element.fire('keydown', { key: ' ' });
    m.element.fire('keyup', { key: ' ' });
    mint.fire('click');
    assert.deepEqual(picked, []);
    assert.deepEqual(closes, []);
    assert.equal(doc.body.contains(m.element), true);
    m.close();
  });

  test('every swatch of SWATCHES is accepted by openMenu and gets a color and a readable text color', async () => {
    const { SWATCHES } = await import('../../src/theme/presets.js');
    const { textOn } = await import('../../src/theme/engine.js');
    const { doc, anchor } = menuWorld();
    const m = openMenu(doc, anchor, SWATCHES.map((s) => ({ swatch: s.value, label: s.name, onSelect() {} })));
    const bs = buttonsOf(m.element);
    assert.equal(bs.length, 6);
    bs.forEach((b, i) => {
      assert.equal(b.props.get('--c'), SWATCHES[i].value);
      assert.equal(b.props.get('--on-c'), textOn(SWATCHES[i].value));
      assert.equal(b.getAttribute('aria-label'), SWATCHES[i].name);
    });
    m.close();
  });
});
