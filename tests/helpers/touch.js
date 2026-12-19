// Touch input for a Playwright page (v1.3.5, brief item 10): the counterpart of `page.mouse` for the specs of the pointer-drag engine
// (v1.3.5) and of the list and the calendar that use it (v1.3.6, v1.5.2). Chromium only: it sends the Chrome DevTools Protocol's
// `Input.dispatchTouchEvent` through a CDP session of the page, so a `{ hasTouch: true }` context (the `mobile` project's) sees real
// `pointerdown`, `pointermove` and `pointerup` events of `pointerType` `touch`.
//
//   const touch = await openTouch(page);   // throws an Error naming CDP when the page's browser is not Chromium: skip first
//   await touch.down(x, y);                // touchStart with one finger (id 1) at (x, y); a second `down` before `up` is an Error
//   await touch.move(x, y, { steps: 5 });  // touchMove along a straight line from the last point, `steps` events, the last one at (x, y)
//   await touch.up();                      // touchEnd, no points left (a no-op when no finger is down)
//   await touch.cancel();                  // touchCancel, no points left (a no-op when no finger is down)
//   await touch.detach();                  // ends the CDP session; every later call is an Error
//
// Each call awaits the CDP reply. Points are CSS pixels of the viewport (`clientX` and `clientY`). `x` and `y` must be finite numbers and
// `steps` a positive integer: a wrong argument is a TypeError naming the function and the argument, never a value.
// This file imports nothing (not even `@playwright/test`), so a unit test loads it in Node with a fake page.

const FINGER = 1;

function checkPoint(fn, x, y) {
  if (!Number.isFinite(x)) throw new TypeError(`${fn}: x must be a finite number`);
  if (!Number.isFinite(y)) throw new TypeError(`${fn}: y must be a finite number`);
}

/** Opens a touch session on `page`: a promise of `{ down, move, up, cancel, detach }`. */
export async function openTouch(page) {
  if (page === null || typeof page !== 'object' || typeof page.context !== 'function') throw new TypeError('openTouch: page must be a Playwright page');
  const context = page.context();
  const name = context.browser()?.browserType().name();
  if (name !== 'chromium') throw new Error('openTouch needs Chromium: CDP Input.dispatchTouchEvent has no other engine');
  const session = await context.newCDPSession(page);
  let last = null;
  let detached = false;

  const send = (type, points) => {
    if (detached) throw new Error('openTouch: the CDP session is detached');
    return session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  };
  const at = (x, y) => [{ x, y, id: FINGER }];

  return Object.freeze({
    async down(x, y) {
      checkPoint('touch.down', x, y);
      if (last !== null) throw new Error('touch.down: a finger is already down');
      await send('touchStart', at(x, y));
      last = { x, y };
    },
    async move(x, y, { steps = 1 } = {}) {
      checkPoint('touch.move', x, y);
      if (!Number.isInteger(steps) || steps < 1) throw new TypeError('touch.move: steps must be a positive integer');
      if (last === null) throw new Error('touch.move: no finger is down');
      const from = last;
      for (let i = 1; i <= steps; i += 1) {
        const px = i === steps ? x : from.x + ((x - from.x) * i) / steps;
        const py = i === steps ? y : from.y + ((y - from.y) * i) / steps;
        await send('touchMove', at(px, py));
        last = { x: px, y: py };
      }
    },
    async up() {
      if (last === null) return;
      last = null;
      await send('touchEnd', []);
    },
    async cancel() {
      if (last === null) return;
      last = null;
      await send('touchCancel', []);
    },
    async detach() {
      if (detached) return;
      detached = true;
      await session.detach();
    },
  });
}
