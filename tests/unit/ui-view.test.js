// tests/unit/ui-view.test.js (v1.5.0, item 9; v1.5.1, item 3: the shared save-and-tell): src/ui/view.js, the List | Calendar switch's logic, over fakes of the shell, the view control, select mode and the month
// and the fake document of tests/helpers/fake-ui-dom.js (for the toast). No browser, no storage.
//
// Shown failing once (a scratch copy, never committed): the view written at creation, select.off() after the view changed, a write for the shown view, a toast per
// failure, a toast for 'unchanged', the month not hidden on the way to the list, and the control followed after creation. createSaveAndTell (v1.5.1): a sentence
// of its own not said, one flag for every saver, and no argument check.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { createSaveAndTell, createViewSwitch } from '../../src/ui/view.js';
import { VIEW_NOT_SAVED } from '../../src/ui/sort.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A view switch over fakes. `stored`: the control's view at creation; `result`: what its change() resolves. Every call goes into `log`. */
function make({ stored = 'list', result = { status: 'saved' } } = {}) {
  const w = createFakeUiDom();
  const toasts = w.doc.createElement('div');
  toasts.id = 'toasts';
  w.doc.body.append(toasts);
  const log = [];
  let state = Object.freeze({ view: stored, stored: true, source: 'stored' });
  const control = {
    state: () => state,
    change: (view) => {
      log.push(`change ${view}`);
      state = Object.freeze({ view, stored: true, source: 'stored' });
      return Promise.resolve(control.result);
    },
    result,
    follow: (view) => { state = Object.freeze({ view, stored: true, source: 'stored' }); },
  };
  const shell = { setView: (view) => log.push(`setView ${view}`) };
  const select = { off: () => log.push('select.off') };
  const month = { show: () => log.push('month.show'), hide: () => log.push('month.hide') };
  const view = createViewSwitch(w.doc, { shell, control, select, month });
  const toastTexts = () => toasts.byClass('toast-text').map((el) => el.text());
  return { view, log, control, toasts, toastTexts };
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
afterEach(() => mock.timers.reset());

describe('createViewSwitch at creation', () => {
  test('the list: the shell shows it, the month is left alone, and nothing is written', () => {
    const { view, log, toastTexts } = make();
    assert.equal(view.view(), 'list');
    assert.deepEqual(log, ['setView list']);
    assert.deepEqual(toastTexts(), []);
  });

  test('a stored calendar: select mode off, the shell, then the month; nothing is written', () => {
    const { view, log } = make({ stored: 'calendar' });
    assert.equal(view.view(), 'calendar');
    assert.deepEqual(log, ['select.off', 'setView calendar', 'month.show']);
  });

  test('the switch and its methods are frozen; a bad argument is a TypeError naming the function', () => {
    const { view } = make();
    assert.ok(Object.isFrozen(view));
    const { doc } = createFakeUiDom();
    const good = { shell: { setView: () => {} }, control: { state: () => ({ view: 'list' }), change: () => {} }, select: { off: () => {} }, month: { show: () => {}, hide: () => {} } };
    assert.throws(() => createViewSwitch(null, good), (e) => e instanceof TypeError && /createViewSwitch: doc/.test(e.message));
    assert.throws(() => createViewSwitch(doc, null), (e) => e instanceof TypeError && /options/.test(e.message));
    for (const name of ['shell', 'control', 'select', 'month']) {
      assert.throws(() => createViewSwitch(doc, { ...good, [name]: {} }), (e) => e instanceof TypeError && e.message.includes(name), name);
    }
  });
});

describe('set and showList', () => {
  test('to the calendar: select.off() first, then the shell and the month, then one write; back: the month hidden first', async () => {
    const { view, log } = make();
    log.length = 0;
    view.set('calendar');
    assert.deepEqual(log, ['select.off', 'setView calendar', 'month.show', 'change calendar']);
    assert.equal(view.view(), 'calendar');
    log.length = 0;
    view.set('list');
    assert.deepEqual(log, ['month.hide', 'setView list', 'change list']);
    assert.equal(view.view(), 'list');
    await settle();
  });

  test('the shown view does nothing: no call and no write', () => {
    const { view, log } = make();
    log.length = 0;
    view.set('list');
    view.showList();
    assert.deepEqual(log, []);
    const calendar = make({ stored: 'calendar' });
    calendar.log.length = 0;
    calendar.view.set('calendar');
    assert.deepEqual(calendar.log, []);
  });

  test('showList() from the calendar is set("list")', async () => {
    const { view, log } = make({ stored: 'calendar' });
    log.length = 0;
    view.showList();
    assert.deepEqual(log, ['month.hide', 'setView list', 'change list']);
    assert.equal(view.view(), 'list');
    await settle();
  });

  test('another tab\'s choice (the control follows it) does not change the page; a press still acts on the shown view', async () => {
    const { view, log, control } = make({ stored: 'calendar' });
    control.follow('list');
    log.length = 0;
    assert.equal(view.view(), 'calendar');
    view.set('calendar');
    assert.deepEqual(log, [], 'the pressed button is the shown view');
    view.set('list');
    assert.deepEqual(log, ['month.hide', 'setView list', 'change list']);
    await settle();
  });

  test('a view outside the two is a TypeError and changes nothing', () => {
    const { view, log } = make();
    log.length = 0;
    for (const bad of ['week', 'month', '', 'Calendar', null, undefined]) {
      assert.throws(() => view.set(bad), (e) => e instanceof TypeError && /^set: view/.test(e.message), String(bad));
    }
    assert.deepEqual(log, []);
    assert.equal(view.view(), 'list');
  });
});

describe('a view that could not be stored', () => {
  test('stays shown and toasts VIEW_NOT_SAVED once per page', async () => {
    const { view, toasts, toastTexts } = make({ result: { status: 'failed', cause: 'readonly' } });
    view.set('calendar');
    await settle();
    assert.equal(view.view(), 'calendar');
    assert.deepEqual(toastTexts(), [VIEW_NOT_SAVED]);
    assert.equal(toasts.byClass('toast-error').length, 1);
    mock.timers.tick(60000);
    assert.deepEqual(toastTexts(), [], 'the toast is gone');
    view.set('list');
    view.set('calendar');
    await settle();
    assert.deepEqual(toastTexts(), [], 'no second toast');
    assert.equal(view.view(), 'calendar');
  });

  test('saved, unchanged and page-only show nothing', async () => {
    for (const status of ['saved', 'unchanged', 'page-only']) {
      const { view, toastTexts } = make({ result: { status } });
      view.set('calendar');
      await settle();
      assert.deepEqual(toastTexts(), [], status);
    }
  });
});

describe('createSaveAndTell (v1.5.1)', () => {
  test('each saver says its own sentence once, for failures only', async () => {
    const { doc } = createFakeUiDom();
    const toasts = doc.createElement('div');
    toasts.id = 'toasts';
    doc.body.append(toasts);
    const said = () => toasts.byClass('toast-text').map((el) => el.text());
    const calls = [];
    let status = 'saved';
    const control = { change: (value) => { calls.push(value); return Promise.resolve({ status }); } };
    const one = createSaveAndTell(doc, control, 'First.');
    const two = createSaveAndTell(doc, control, 'Second.');
    one('a');
    await settle();
    assert.deepEqual(said(), []);
    status = 'failed';
    one('b');
    await settle();
    assert.deepEqual(said(), ['First.']);
    two('c');
    await settle();
    assert.deepEqual(said(), ['Second.']);
    mock.timers.tick(60_000);
    one('d');
    two('e');
    await settle();
    assert.deepEqual(said(), []);
    assert.deepEqual(calls, ['a', 'b', 'c', 'd', 'e']);
  });

  test('a bad argument is a TypeError that names the function', () => {
    const { doc } = createFakeUiDom();
    const control = { change: () => {} };
    assert.throws(() => createSaveAndTell(null, control, 'x'), /^TypeError: createSaveAndTell: doc/);
    assert.throws(() => createSaveAndTell(doc, {}, 'x'), /^TypeError: createSaveAndTell: control/);
    assert.throws(() => createSaveAndTell(doc, control, ''), /^TypeError: createSaveAndTell: text/);
  });
});
