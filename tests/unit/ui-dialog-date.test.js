// tests/unit/ui-dialog-date.test.js (v1.5.2, Part 2, item 4): src/ui/dialog-date.js in Node, over the small fake document (tests/helpers/fake-ui-dom.js, live
// mode) with the real src/ui/dialogs.js. The first focus, the Tab order and the native date field are the browser's: tests/e2e/app/move-date.spec.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the field not filled with `due`; a date check
// of `value !== ''`; the error not emptied before it is filled, or left after input; Enter's repeat, composition or top-dialog guard dropped; Ctrl+Enter not
// Move; a result for Cancel; the argument checks dropped.

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { FakeEl, createFakeUiDom } from '../helpers/fake-ui-dom.js';
import { openDateDialog } from '../../src/ui/dialog-date.js';
import { confirmDialog } from '../../src/ui/dialogs.js';
import { WORDS } from '../../src/ui/list-model.js';

const opened = [];
afterEach(async () => {
  // a test that left a dialog open closes it: dialogs.js keeps a stack of open dialogs for the whole process
  for (const w of opened.splice(0)) for (const d of w.dialogs().reverse()) d.fire('cancel');
});

function world() {
  const w = createFakeUiDom({ live: true });
  w.doc.defaultView.Node = FakeEl; // openDialog takes nodes as content
  // the fake finds nothing by selector: give the dialog's body its field, so that 'first' focuses it as a browser does
  const create = w.doc.createElement;
  w.doc.createElement = (tag) => {
    const el = create(tag);
    if (tag === 'div') el.querySelectorAll = () => (el.className === 'dlg-body' ? el.byTag('input') : []);
    return el;
  };
  opened.push(w);
  return w;
}

/** Open the dialog over a new page. `result()` is the settled value, or 'open' while it is not settled. */
function open(opts = { title: 'Report', due: '2026-12-21' }) {
  const w = world();
  let settled = 'open';
  openDateDialog(w.doc, opts).then((v) => { settled = v; });
  const dialog = w.dialogs()[0];
  const input = dialog.byTag('input')[0];
  const error = dialog.byClass('task-error')[0];
  const button = (label) => dialog.byTag('button').find((b) => b.textContent === label);
  const result = async () => {
    await new Promise((r) => setImmediate(r));
    return settled;
  };
  return { w, dialog, input, error, button, result };
}

const enter = (el, extra = {}) => el.fire('keydown', { key: 'Enter', ...extra });
const errorShows = (t) => {
  assert.equal(t.error.hidden, false);
  assert.equal(t.error.textContent, WORDS.moveDateNeeded);
  assert.equal(t.input.getAttribute('aria-invalid'), 'true');
  assert.equal(t.input.getAttribute('aria-describedby'), t.error.id);
  assert.equal(t.w.doc.activeElement, t.input);
};
const errorGone = (t) => {
  assert.equal(t.error.hidden, true);
  assert.equal(t.error.textContent, '');
  assert.equal(t.input.getAttribute('aria-invalid'), null);
  assert.equal(t.input.getAttribute('aria-describedby'), null);
};

describe('openDateDialog', () => {
  test('the heading names the item; one labelled date field with the date and no max, Cancel and Move, no form; the field has the first focus', () => {
    const t = open();
    assert.equal(t.dialog.byTag('h2')[0].textContent, WORDS.moveDateTitle('Report'));
    assert.equal(t.dialog.byTag('input').length, 1);
    assert.equal(t.input.type, 'date');
    assert.equal(t.input.value, '2026-12-21');
    assert.equal(t.input.getAttribute('max'), null, 'a max makes Chromium push a typed year\'s first digits out: 202777 would read as 2777');
    const label = t.dialog.byTag('label')[0];
    assert.equal(label.byTag('span')[0].textContent, WORDS.moveDateField);
    assert.ok(label.contains(t.input));
    assert.equal(t.dialog.byTag('form').length, 0);
    assert.deepEqual(t.dialog.byClass('dlg-actions')[0].byTag('button').map((b) => [b.textContent, b.className]), [['Cancel', ''], [WORDS.moveDateConfirm, 'primary-btn']]);
    assert.equal(t.w.doc.activeElement, t.input);
    assert.equal(t.error.getAttribute('role'), 'alert');
    assert.ok(!label.contains(t.error), 'an error is not part of the field\'s name');
    errorGone(t);
    assert.equal(open({ title: '<b>x</b>', due: '' }).dialog.byTag('h2')[0].textContent, WORDS.moveDateTitle('<b>x</b>'), 'the title is text');
  });

  test('Move resolves the field\'s date and closes; an unchanged date is resolved too (the caller decides)', async () => {
    const t = open();
    t.input.value = '2027-01-05';
    t.button(WORDS.moveDateConfirm).click();
    assert.equal(await t.result(), '2027-01-05');
    assert.equal(t.w.dialogs().length, 0);
    const u = open();
    u.button(WORDS.moveDateConfirm).click();
    assert.equal(await u.result(), '2026-12-21');
  });

  test('Cancel, Esc and ✕ resolve null, whatever the field holds', async () => {
    for (const end of [(t) => t.button('Cancel').click(), (t) => t.dialog.fire('cancel'), (t) => t.dialog.byTag('button').find((b) => b.getAttribute('aria-label') === 'Close').click()]) {
      const t = open();
      t.input.value = '2027-01-05';
      end(t);
      assert.equal(await t.result(), null);
      assert.equal(t.w.dialogs().length, 0);
    }
  });

  test('a value that is not a date (empty, a six-digit year, no such day, a half-typed year) shows the error and keeps the dialog open; it goes at the next input', async () => {
    for (const value of ['', '102026-12-25', '2026-02-30', '0002-12-25', '0277-12-25']) {
      const t = open();
      t.input.value = value;
      t.w.doc.activeElement = t.w.doc.body;
      t.button(WORDS.moveDateConfirm).click();
      errorShows(t);
      assert.equal(await t.result(), 'open', value);
      t.input.fire('input');
      errorGone(t);
    }
  });

  test('a year below 1000 that the item already has is resolved unchanged; only a new one is refused', async () => {
    const t = open({ title: 'x', due: '0277-01-05' });
    t.button(WORDS.moveDateConfirm).click();
    assert.equal(await t.result(), '0277-01-05');
    const u = open({ title: 'x', due: '0277-01-05' });
    u.input.value = '1000-01-01';
    u.button(WORDS.moveDateConfirm).click();
    assert.equal(await u.result(), '1000-01-01');
  });

  test('a second Enter fills the error again: it is emptied first, so it is read again', () => {
    const t = open({ title: 'x', due: '' });
    enter(t.input);
    errorShows(t);
    const writes = [];
    let text = t.error.textContent;
    Object.defineProperty(t.error, 'textContent', { get: () => text, set: (v) => { writes.push(v); text = v; }, configurable: true });
    enter(t.input);
    assert.deepEqual(writes, ['', WORDS.moveDateNeeded]);
  });

  test('Enter in the field and Ctrl or Cmd+Enter are Move; Enter is prevented', async () => {
    for (const extra of [{}, { ctrlKey: true }, { metaKey: true }]) {
      const t = open();
      t.input.value = '2026-12-24';
      const ev = enter(t.input, extra);
      assert.equal(ev.defaultPrevented, true);
      assert.equal(await t.result(), '2026-12-24');
    }
    const t = open();
    const ev = enter(t.button('Cancel'), { ctrlKey: true });
    assert.equal(ev.defaultPrevented, true, 'Ctrl+Enter anywhere in the dialog');
    assert.equal(await t.result(), '2026-12-21');
    const u = open();
    assert.equal(enter(u.button('Cancel')).defaultPrevented, false, 'a plain Enter on a button is the button\'s own');
    assert.equal(await u.result(), 'open');
  });

  test('not Move: a repeated key, a composed text, a dialog above this one', async () => {
    for (const extra of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }, { repeat: true, ctrlKey: true }, { isComposing: true, ctrlKey: true }]) {
      const t = open();
      enter(t.input, extra);
      assert.equal(await t.result(), 'open', JSON.stringify(extra));
    }
    const t = open();
    const above = confirmDialog(t.w.doc, { title: 'Above', text: 'x' });
    enter(t.input);
    enter(t.input, { ctrlKey: true });
    assert.equal(await t.result(), 'open');
    t.w.dialogs()[1].fire('cancel');
    await above;
    enter(t.input);
    assert.equal(await t.result(), '2026-12-21');
  });

  test('argument errors are TypeErrors that name the function and the field, never a value, and open nothing', () => {
    const w = world();
    for (const [doc, opts, re] of [
      [null, { title: 'x', due: '' }, /openDateDialog: doc/], [w.doc, null, /openDateDialog: options/], [w.doc, { due: '' }, /openDateDialog: title/],
      [w.doc, { title: 7, due: '' }, /openDateDialog: title/], [w.doc, { title: 'x' }, /openDateDialog: due/], [w.doc, { title: 'x', due: '2026-02-30' }, /openDateDialog: due/],
      [w.doc, { title: 'x', due: 'secret' }, /openDateDialog: due/],
    ]) {
      assert.throws(() => openDateDialog(doc, opts), (e) => e instanceof TypeError && re.test(e.message) && !e.message.includes('secret'));
    }
    assert.equal(w.dialogs().length, 0);
  });
});
