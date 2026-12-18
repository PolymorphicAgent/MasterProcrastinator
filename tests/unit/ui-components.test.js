// Unit tests of the new app's components (v1.3.2, brief items 13 to 16, 20): src/ui/{dialogs,toasts,menus,select}.js in Node, no browser.
//
//   - the pure steps `trapStep` and `menuStep` over a table of cases (both wraps, the -1 starts, counts 0 and 1, Home and End, a bad key);
//   - `createToastTimer` under mock.timers (the end, a pause, the time left on resume, stop, Infinity, once);
//   - every component's argument checks (a TypeError that names the function and the field and never holds a value; a planted 'SECRET' value
//     never appears in a message), with the fake document the brief spells out: { defaultView: { Node: class {}, Element: class {} } };
//   - importing each module in Node succeeds (no `document` or `window` at top level).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): `menuStep` skipping an item
// (ArrowDown from 0 giving 2: the table fails), the timer's `resume` restarting from `ms` instead of the time left (the "time left" case
// fails), and no upper bound on `ms` (the 2 ** 31 case fails).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { DISMISS, confirmDialog, openDialog, topDialog, trapStep } from '../../src/ui/dialogs.js';
import { ACTION_TOAST_MS, MAX_TIMER_MS, TOAST_MS, createToastTimer, showToast } from '../../src/ui/toasts.js';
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
    assert.match(problem(() => openMenu(doc, anchor, [], { focus: 'middle' })), /openMenu: focus/);
    assert.match(problem(() => openMenu(doc, anchor, [], { onClose: 5 })), /openMenu: onClose/);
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
      () => openMenu(doc, anchor, [], { focus: SECRET }),
      () => createSelect(doc, { options: [o[0], o[0]], label: SECRET }),
      () => createSelect(doc, { options: o, value: `${SECRET}!`, label: SECRET }),
      () => createSelect(doc, { options: o, label: SECRET, labelledBy: SECRET }),
      () => createToastTimer({ ms: SECRET, onEnd() {} }),
      () => menuStep(3, 0, SECRET),
    ];
    for (const attempt of attempts) assert.doesNotMatch(problem(attempt), new RegExp(SECRET));
  });
});
