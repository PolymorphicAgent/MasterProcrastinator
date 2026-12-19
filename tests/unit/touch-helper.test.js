// tests/helpers/touch.js (v1.3.5, item 10): openTouch over a fake page whose context records every CDP `send`. No browser.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { openTouch } from '../helpers/touch.js';

/** A fake Playwright page: `calls` holds every [method, params] sent, `detached` counts detaches. */
function fakePage(browserName = 'chromium') {
  const calls = [];
  const state = { detached: 0, sessions: 0 };
  const session = {
    async send(method, params) {
      calls.push([method, JSON.parse(JSON.stringify(params))]);
      return {};
    },
    async detach() {
      state.detached += 1;
    },
  };
  const context = {
    browser: () => (browserName === null ? null : { browserType: () => ({ name: () => browserName }) }),
    async newCDPSession(page) {
      assert.equal(page, pageObject);
      state.sessions += 1;
      return session;
    },
  };
  const pageObject = { context: () => context };
  return { page: pageObject, calls, state };
}

const events = (calls) => calls.map(([method, params]) => {
  assert.equal(method, 'Input.dispatchTouchEvent');
  return [params.type, params.touchPoints.map((p) => [p.x, p.y, p.id])];
});

describe('openTouch (tests/helpers/touch.js)', () => {
  test('down, move, up send touchStart, touchMove and touchEnd with the finger id 1 and no points at the end', async () => {
    const { page, calls, state } = fakePage();
    const touch = await openTouch(page);
    assert.equal(state.sessions, 1);
    await touch.down(10, 20);
    await touch.move(30, 40);
    await touch.up();
    assert.deepEqual(events(calls), [
      ['touchStart', [[10, 20, 1]]],
      ['touchMove', [[30, 40, 1]]],
      ['touchEnd', []],
    ]);
  });

  test('cancel sends touchCancel with no points, and a second finger-less call sends nothing', async () => {
    const { page, calls } = fakePage();
    const touch = await openTouch(page);
    await touch.down(1, 2);
    await touch.cancel();
    await touch.up();
    await touch.cancel();
    assert.deepEqual(events(calls), [['touchStart', [[1, 2, 1]]], ['touchCancel', []]]);
  });

  test('steps interpolates from the last point: three steps from (0, 0) to (30, 60) send (10, 20), (20, 40), (30, 60)', async () => {
    const { page, calls } = fakePage();
    const touch = await openTouch(page);
    await touch.down(0, 0);
    await touch.move(30, 60, { steps: 3 });
    assert.deepEqual(events(calls).slice(1), [
      ['touchMove', [[10, 20, 1]]],
      ['touchMove', [[20, 40, 1]]],
      ['touchMove', [[30, 60, 1]]],
    ]);
  });

  test('a second move interpolates from where the first ended, and the last point is exactly the target', async () => {
    const { page, calls } = fakePage();
    const touch = await openTouch(page);
    await touch.down(0, 0);
    await touch.move(10, 10);
    await touch.move(10, 0.3, { steps: 7 });
    const moves = events(calls).slice(2);
    assert.equal(moves.length, 7);
    assert.equal(moves[0][1][0][1], 10 + ((0.3 - 10) * 1) / 7);
    assert.deepEqual(moves[6][1][0].slice(0, 2), [10, 0.3]);
  });

  test('a new touch can start after an end and after a cancel', async () => {
    const { page, calls } = fakePage();
    const touch = await openTouch(page);
    await touch.down(5, 5);
    await touch.up();
    await touch.down(6, 6);
    await touch.cancel();
    await touch.down(7, 7);
    assert.deepEqual(events(calls).map((e) => e[0]), ['touchStart', 'touchEnd', 'touchStart', 'touchCancel', 'touchStart']);
  });

  test('a page whose browser is not Chromium (or has none) is an Error naming CDP, and no session is opened', async () => {
    for (const name of ['firefox', 'webkit', null]) {
      const { page, state } = fakePage(name);
      await assert.rejects(openTouch(page), (e) => e instanceof Error && !(e instanceof TypeError) && /CDP/.test(e.message));
      assert.equal(state.sessions, 0);
    }
  });

  test('a caller\'s mistake is a TypeError naming the function and the argument, never a value', async () => {
    await assert.rejects(openTouch(null), (e) => e instanceof TypeError && /openTouch: page/.test(e.message));
    await assert.rejects(openTouch({}), (e) => e instanceof TypeError && /openTouch: page/.test(e.message));
    const { page, calls } = fakePage();
    const touch = await openTouch(page);
    await assert.rejects(touch.down(NaN, 1), (e) => e instanceof TypeError && /touch\.down: x/.test(e.message));
    await assert.rejects(touch.down(1, '2'), (e) => e instanceof TypeError && /touch\.down: y/.test(e.message));
    await touch.down(1, 1);
    await assert.rejects(touch.move(1, 1, { steps: 0 }), (e) => e instanceof TypeError && /touch\.move: steps/.test(e.message));
    await assert.rejects(touch.move(1, 1, { steps: 1.5 }), (e) => e instanceof TypeError && /touch\.move: steps/.test(e.message));
    await assert.rejects(touch.move(Infinity, 1), (e) => e instanceof TypeError && /touch\.move: x/.test(e.message));
    assert.equal(calls.length, 1, 'only the valid down was sent');
  });

  test('a down while a finger is down, and a move with none, are Errors that send nothing', async () => {
    const { page, calls } = fakePage();
    const touch = await openTouch(page);
    await assert.rejects(touch.move(1, 1), /no finger is down/);
    await touch.down(1, 1);
    await assert.rejects(touch.down(2, 2), /already down/);
    assert.equal(calls.length, 1);
  });

  test('detach ends the session once, and every later call is an Error', async () => {
    const { page, state } = fakePage();
    const touch = await openTouch(page);
    await touch.detach();
    await touch.detach();
    assert.equal(state.detached, 1);
    await assert.rejects(touch.down(1, 1), /detached/);
    assert.ok(Object.isFrozen(touch));
  });
});
