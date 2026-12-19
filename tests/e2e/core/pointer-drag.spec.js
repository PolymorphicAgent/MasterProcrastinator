// src/ui/pointer-drag.js in the browser's own engines (v1.3.5, brief items 12 and 13). The unit tests (ui-pointer-drag.test.js) run the engine over a fake
// document; this spec drives it on a dev-only harness page (tests/harness/drag.html: a sticky 80 px header, a 40-item list and a 35-cell grid, two
// engines, `window.__drag` with the log of every callback) with the real mouse in desktop, tablet and mobile (the @smoke tests also in firefox and
// webkit) and, in the mobile project, with CDP touch (tests/helpers/touch.js). The page runs under classic's CSP and touches no storage.
//
//   PD1..PD17   the mouse: a drag, the threshold, the swallowed click, Esc, the slot of the source, the list's sides and a scroll, autoscroll (a fake
//               clock steps the frames), a refused press, a redraw and a dialog mid-drag, the cells, blur and buttons, forced colors, two engines, the line at the list's ends, the ghost's look against a card rule
//   PT1..PT4    touch (mobile, Chromium only): the drag and its `touch-action`, the 10 px start and a cancel, the swallowed click 40 times, autoscroll
//
// Positions are read from the page, never written down. A test that is not about autoscroll keeps every point it uses at least EDGE px inside the band
// (below the sticky header, above the bottom edge) and asserts it before the drag. Every test calls guard() through the file (no allowance), and the
// afterEach checks that a passing test left the page clean: both engines idle, no ghost, line, faded source, marked cell or `data-dragging`.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { openTouch } from '../../helpers/touch.js';
import { EDGE, MAX_SPEED } from '../../../src/ui/pointer-drag.js';

guard();

const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const handleOf = (page, id) => page.locator(`#list li[data-id="${id}"] .drag-handle`);
const itemOf = (page, id) => page.locator(`#list li[data-id="${id}"]`);
const chipOf = (page, id) => page.locator(`#cells .h-chip[data-id="${id}"]`);
const cellOf = (page, day) => page.locator(`#cells .h-cell[data-day="${day}"]`);
const logOf = (page) => page.evaluate(() => window.__drag.log);
const clicksOf = (page) => page.evaluate(() => ({ ...window.__drag.clicks }));
const NO_CLICKS = { handle: 0, item: 0, list: 0, body: 0 };

async function boxOf(locator) {
  const b = await locator.boundingBox();
  expect(b, 'the element has a box').not.toBeNull();
  return b;
}

/** Open the harness; with `clock`, a fake clock is installed before the load and paused a minute later (frames move only by `runFor`). */
async function openHarness(page, { clock = false } = {}) {
  if (clock) await page.clock.install({ time: new Date('2026-12-19T12:00:00Z') });
  await page.goto('/tests/harness/drag.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  if (clock) await page.clock.pauseAt(new Date('2026-12-19T12:01:00Z'));
}

async function scrollTo(page, y) {
  await page.evaluate((to) => window.scrollTo(0, to), y);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(y);
}

/** Scrolls so that the middle of the day grid is the middle of the viewport. */
async function scrollGridMiddle(page) {
  await page.evaluate(() => {
    const r = document.getElementById('cells').getBoundingClientRect();
    window.scrollBy(0, r.top + r.height / 2 - window.innerHeight / 2);
  });
  await expect.poll(() => page.evaluate(() => {
    const r = document.getElementById('cells').getBoundingClientRect();
    return Math.abs(r.top + r.height / 2 - window.innerHeight / 2) < 1;
  })).toBe(true);
}

/** Every y is at least EDGE px inside the band: below the header's bottom and above the viewport's bottom. */
async function expectInBand(page, ys) {
  const band = await page.evaluate(() => ({ top: document.querySelector('.h-head').getBoundingClientRect().bottom, bottom: window.innerHeight }));
  for (const y of ys) {
    expect(y, 'a point of the test is clear of the top edge zone').toBeGreaterThanOrEqual(band.top + EDGE);
    expect(y, 'a point of the test is clear of the bottom edge zone').toBeLessThanOrEqual(band.bottom - EDGE);
  }
}

/** Mouse down on the middle of `locator` (the page must be in band for it). Returns the press point. */
async function grab(page, locator) {
  const p = center(await boxOf(locator));
  await expectInBand(page, [p.y]);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  return p;
}

const stateOf = (page) => page.evaluate(() => ({ list: window.__drag.list.state(), cells: window.__drag.cells.state() }));
const collapsed = (page) => page.evaluate(() => getSelection().isCollapsed);
const ghostOf = (page) => page.locator('.drag-ghost');
const lineOf = (page) => page.locator('.drop-line');

/**
 * Is the drop line the topmost thing at its own centre, ghost included? Both are `pointer-events: none` (and the ghost `inert`), so a hit test
 * can't see them: for the probe the ghost's `inert` goes and both get `pointer-events: auto`, `elementFromPoint` answers, and everything is put back.
 * `toBeVisible()` ignores occlusion, which is how a line under the 95% opaque ghost went unseen (review U5-1).
 */
const lineOnTop = (page) => page.evaluate(() => {
  const line = document.querySelector('.drop-line');
  const ghost = document.querySelector('.drag-ghost');
  const r = line.getBoundingClientRect();
  const was = { inert: ghost.hasAttribute('inert'), ghost: ghost.style.pointerEvents, line: line.style.pointerEvents };
  ghost.removeAttribute('inert');
  ghost.style.pointerEvents = 'auto';
  line.style.pointerEvents = 'auto';
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const top = document.elementFromPoint(cx, cy);
  const covered = ghost.getBoundingClientRect();
  ghost.style.pointerEvents = was.ghost;
  line.style.pointerEvents = was.line;
  if (was.inert) ghost.setAttribute('inert', '');
  return {
    top: top === line ? 'line' : ghost.contains(top) ? 'ghost' : 'other',
    underGhost: cy >= covered.top && cy <= covered.bottom && cx >= covered.left && cx <= covered.right,
  };
});

/** The y of the gap in front of an item (the list's items are 8 px apart). */
const gapBefore = (box) => box.y - 4;

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== 'passed' || page.isClosed()) return;
  const s = await stateOf(page);
  expect(s, 'both engines are idle at the end of the test').toEqual({ list: 'idle', cells: 'idle' });
  expect(await page.locator('.drag-ghost, .drop-line, .dragging-src, [data-drop-target], :root[data-dragging]').count(), 'the page is clean').toBe(0);
});

// ---------- the mouse ----------

test('PD1: a mouse drag shows the ghost and the line, and a drop moves the item', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const item3 = await boxOf(itemOf(page, 'h03'));
  const item6 = await boxOf(itemOf(page, 'h06'));
  const item7 = await boxOf(itemOf(page, 'h07'));
  const p = await grab(page, handleOf(page, 'h03'));
  const grabAt = { x: p.x - item3.x, y: p.y - item3.y };
  const to = { x: item7.x + 100, y: gapBefore(item7) };
  await expectInBand(page, [to.y]);
  // the move across the titles, a step at a time: the text under the pointer is never selected
  for (let i = 1; i <= 6; i += 1) {
    await page.mouse.move(p.x + ((to.x - p.x) * i) / 6, p.y + ((to.y - p.y) * i) / 6);
    expect(await collapsed(page), `no text is selected after step ${i}`).toBe(true);
  }

  const ghost = ghostOf(page);
  await expect(ghost).toHaveCount(1);
  await expect(ghost).toHaveAttribute('aria-hidden', 'true');
  await expect(ghost).toHaveAttribute('inert', '');
  await expect(ghost.locator('[id], [name]')).toHaveCount(0);
  await expect(ghost).toHaveAttribute('data-id', 'h03');
  await expect(ghost.locator('.h-title')).toHaveText('Item 3');
  expect(await ghost.evaluate((g) => g.parentElement === document.body), 'the ghost is a child of <body>').toBe(true);
  const gb = await boxOf(ghost);
  expect(Math.abs(gb.x - (to.x - grabAt.x))).toBeLessThanOrEqual(1);
  expect(Math.abs(gb.y - (to.y - grabAt.y))).toBeLessThanOrEqual(1);
  expect(Math.abs(gb.width - item3.width)).toBeLessThanOrEqual(1);
  await expect(itemOf(page, 'h03')).toHaveClass(/dragging-src/);
  await expect(page.locator('html')).toHaveAttribute('data-dragging', 'list');
  await expect(lineOf(page)).toHaveCount(1);
  await expect(lineOf(page)).toBeVisible();
  const seen = await lineOnTop(page);
  expect(seen.underGhost, 'the ghost covers the centre of the line here (the pointer is in the gap), so the order of the two is what the test judges').toBe(true);
  expect(seen.top, 'the drop line is above the ghost at its own centre').toBe('line');
  const line = await boxOf(lineOf(page));
  const lineCentre = line.y + line.height / 2;
  expect(lineCentre, 'the line lies in the gap between items 6 and 7').toBeGreaterThanOrEqual(item6.y + item6.height - 1);
  expect(lineCentre).toBeLessThanOrEqual(item7.y + 1);
  expect(Math.abs(line.width - item7.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(line.x - item7.x)).toBeLessThanOrEqual(1);
  await page.mouse.up();

  const log = await logOf(page);
  expect(log.map((r) => [r.at, r.engine, r.id])).toEqual([['start', 'list', 'h03'], ['drop', 'list', 'h03'], ['end', 'list', 'h03']]);
  expect(log[1].slot).toBe(5);
  expect(log[1].place.before[0]).toBe('h07');
  expect(log[1].place.after[0]).toBe('h06');
  expect(log[2]).toMatchObject({ dropped: true, reason: 'drop' });
  const order = await page.evaluate(() => window.__drag.order());
  expect(order.slice(0, 8)).toEqual(['h01', 'h02', 'h04', 'h05', 'h06', 'h03', 'h07', 'h08']);

  // upwards: the tenth item to the gap before the second
  await scrollTo(page, 60);
  const second = await boxOf(page.locator('#list li').nth(1));
  const q = await grab(page, handleOf(page, 'h10'));
  const up = { x: second.x + 100, y: gapBefore(second) };
  await expectInBand(page, [up.y]);
  for (let i = 1; i <= 6; i += 1) {
    await page.mouse.move(q.x + ((up.x - q.x) * i) / 6, q.y + ((up.y - q.y) * i) / 6);
    expect(await collapsed(page), `no text is selected after the upward step ${i}`).toBe(true);
  }
  await page.mouse.up();
  const expected = [...order];
  expected.splice(expected.indexOf('h10'), 1);
  expected.splice(1, 0, 'h10');
  expect(await page.evaluate(() => window.__drag.order())).toEqual(expected);
});

test('PD2: a press under the threshold is a click, six pixels is a drag', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  for (const [dx, dy] of [[0, 5], [3, 4]]) {
    const p = await grab(page, handleOf(page, 'h03'));
    await page.mouse.move(p.x + dx, p.y + dy);
    await page.mouse.up();
  }
  expect(await logOf(page), 'nothing is reported for a press under the threshold').toEqual([]);
  expect((await clicksOf(page)).handle, 'both presses ended in a click on the handle').toBe(2);
  expect(await stateOf(page)).toEqual({ list: 'idle', cells: 'idle' });

  // six pixels in three steps of two: the distance is measured from the press point
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x, p.y + 2);
  await page.mouse.move(p.x, p.y + 4);
  expect((await stateOf(page)).list, 'four pixels from the press point: still a press').toBe('pressed');
  await page.mouse.move(p.x, p.y + 6);
  await expect.poll(() => stateOf(page).then((s) => s.list)).toBe('dragging');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await logOf(page)).map((r) => r.at)).toEqual(['start', 'end']);
});

test('PD3: the click after a drag is swallowed, a plain click right after is not', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  // 1. a dropped drag
  let p = await grab(page, handleOf(page, 'h03'));
  const item7 = await boxOf(itemOf(page, 'h07'));
  await expectInBand(page, [gapBefore(item7)]);
  await page.mouse.move(p.x, gapBefore(item7), { steps: 6 });
  await page.mouse.up();
  expect((await logOf(page)).at(-1)).toMatchObject({ at: 'end', reason: 'drop' });
  // (a drop redraws the list, so the pressed handle is gone and no click could fire here: the swallowing is held by cases 2 and 3, review C5-3)
  expect(await clicksOf(page), 'no click after a drop').toEqual(NO_CLICKS);
  // 2. released outside the list: no target
  p = await grab(page, handleOf(page, 'h04'));
  const listBox = await boxOf(page.locator('#list'));
  await page.mouse.move(listBox.x + listBox.width + 5, p.y + 80, { steps: 6 });
  await page.mouse.up();
  expect((await logOf(page)).at(-1)).toMatchObject({ at: 'end', dropped: false, reason: 'no-target' });
  expect(await clicksOf(page), 'no click after a release with no target').toEqual(NO_CLICKS);
  // 3. cancelled with Esc
  p = await grab(page, handleOf(page, 'h05'));
  await page.mouse.move(p.x, p.y + 100, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await logOf(page)).at(-1)).toMatchObject({ at: 'end', dropped: false, reason: 'escape' });
  expect(await clicksOf(page), 'no click after Esc').toEqual(NO_CLICKS);
  // a plain click, at once: it is the user's and reaches the page
  await handleOf(page, 'h05').click();
  expect((await clicksOf(page)).handle, 'the plain click is counted').toBe(1);
});

test('PD4: Esc during a drag cancels it and is not passed on; Esc during a press keeps its other meanings', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const snap = () => page.evaluate(() => ({ active: document.activeElement.tagName + '#' + document.activeElement.id, order: window.__drag.order() }));
  const before = await snap();
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x, p.y + 100, { steps: 5 });
  await expect(ghostOf(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(ghostOf(page)).toHaveCount(0);
  const log = await logOf(page);
  expect(log.at(-1)).toMatchObject({ at: 'end', dropped: false, reason: 'escape' });
  expect(log.some((r) => r.at === 'drop')).toBe(false);
  expect(await page.evaluate(() => window.__drag.keys), 'the key was stopped').not.toContain('Escape');
  await page.mouse.up();
  expect(await clicksOf(page), 'the release swallows its click').toEqual(NO_CLICKS);
  expect(await snap()).toEqual(before);

  // Esc during a press under the threshold: it goes on, and the press is over
  const q = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(q.x, q.y + 3);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.__drag.keys), 'the key went on to the page').toContain('Escape');
  await page.mouse.move(q.x, q.y + 60, { steps: 4 });
  expect(await stateOf(page), 'moving on after Esc starts no drag').toEqual({ list: 'idle', cells: 'idle' });
  await page.mouse.up();
  expect((await logOf(page)).length, 'the press left no log entry').toBe(log.length);
  expect(await snap()).toEqual(before);
});

test('PD5: no line over the source\'s own slot, and a release there is same-place', async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const item3 = await boxOf(itemOf(page, 'h03'));
  const item4 = await boxOf(itemOf(page, 'h04'));
  const item5 = await boxOf(itemOf(page, 'h05'));
  const p = await grab(page, handleOf(page, 'h03'));
  const x = p.x + 40;
  await page.mouse.move(x, p.y + 4, { steps: 3 });
  await expect(ghostOf(page)).toHaveCount(1);
  await page.mouse.move(x, item3.y + item3.height * 0.75, { steps: 2 });
  await expect(lineOf(page), 'over the source\'s lower half').toBeHidden();
  await page.mouse.move(x, item4.y + item4.height * 0.25, { steps: 2 });
  await expect(lineOf(page), 'over the next item\'s upper half').toBeHidden();
  await page.mouse.move(x, item5.y + item5.height * 0.75, { steps: 2 });
  await expect(lineOf(page), 'the line shows over another slot').toBeVisible();
  await page.mouse.move(x, item4.y + item4.height * 0.25, { steps: 2 });
  await expect(lineOf(page)).toBeHidden();
  await page.mouse.up();
  const log = await logOf(page);
  expect(log.map((r) => r.at)).toEqual(['start', 'end']);
  expect(log[1]).toMatchObject({ dropped: false, reason: 'same-place' });
  expect(await page.evaluate(() => window.__drag.order().slice(0, 5))).toEqual(['h01', 'h02', 'h03', 'h04', 'h05']);
});

test('PD6: beyond the list\'s side there is no target, and a scroll mid-drag re-targets', async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const p = await grab(page, handleOf(page, 'h03'));
  const listBox = await boxOf(page.locator('#list'));
  const item7 = await boxOf(itemOf(page, 'h07'));
  await expectInBand(page, [gapBefore(item7)]);
  await page.mouse.move(listBox.x + listBox.width + 5, p.y + 40, { steps: 5 });
  await expect(ghostOf(page)).toHaveCount(1);
  await expect(lineOf(page), 'no line beyond the list\'s side').toBeHidden();

  const at = { x: p.x + 40, y: gapBefore(item7) };
  await page.mouse.move(at.x, at.y, { steps: 5 });
  await expect(lineOf(page)).toBeVisible();
  const line0 = await boxOf(lineOf(page));
  await page.evaluate(() => window.scrollBy(0, 200));
  await expect.poll(async () => Math.abs((await boxOf(lineOf(page))).y - line0.y), { message: 'the line moved to the gap now under the pointer' }).toBeGreaterThan(10);
  const line1 = await boxOf(lineOf(page));
  expect(Math.abs(line1.y + line1.height / 2 - at.y), 'and it is near the pointer').toBeLessThanOrEqual(34);
  await page.mouse.up();
  const drop = (await logOf(page)).find((r) => r.at === 'drop');
  expect(drop.slot, 'the drop is at the slot under the pointer after the scroll').toBeGreaterThan(5);

  // and a release beyond the side drops nothing
  await scrollTo(page, 0);
  const q = await grab(page, handleOf(page, 'h01'));
  const lb = await boxOf(page.locator('#list'));
  await page.mouse.move(lb.x + lb.width + 5, q.y + 40, { steps: 5 });
  await page.mouse.up();
  expect((await logOf(page)).at(-1)).toMatchObject({ at: 'end', dropped: false, reason: 'no-target' });
});

/** The ids of the items whose top is at or below the bottom of the viewport. */
const belowFold = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#list li')).filter((li) => li.getBoundingClientRect().top >= window.innerHeight).map((li) => li.getAttribute('data-id')));

test('PD7: the pointer at the bottom edge scrolls the page down at the edge speed', async ({ page }) => {
  await openHarness(page, { clock: true });
  await scrollTo(page, 0);
  const H = await page.evaluate(() => window.innerHeight);
  const fold = await belowFold(page);
  expect(fold.length).toBeGreaterThan(5);
  const p = await grab(page, handleOf(page, 'h02'));
  await page.mouse.move(p.x + 40, H - 1, { steps: 5 });
  const y0 = await page.evaluate(() => window.scrollY);
  await page.clock.runFor(1000);
  const moved = (await page.evaluate(() => window.scrollY)) - y0;
  const full = (MAX_SPEED * 63) / 64;
  expect(moved, 'about one second at 63/64 of the full speed').toBeGreaterThan(0.9 * full);
  expect(moved).toBeLessThan(1.05 * full);
  await expect(lineOf(page), 'the line follows the content').toBeVisible();
  const line = await boxOf(lineOf(page));
  expect(Math.abs(line.y - H), 'the line is at the bottom of the viewport').toBeLessThanOrEqual(70);
  await page.mouse.up();
  const drop = (await logOf(page)).find((r) => r.at === 'drop');
  expect(fold, 'the drop is at an item that was below the fold').toContain(drop.place.before[0]);

  // half way into the zone: half the speed
  await scrollTo(page, 0);
  const q = await grab(page, handleOf(page, 'h01'));
  await page.mouse.move(q.x + 40, H - 32, { steps: 5 });
  const z0 = await page.evaluate(() => window.scrollY);
  await page.clock.runFor(1000);
  const half = (await page.evaluate(() => window.scrollY)) - z0;
  expect(half).toBeGreaterThan(0.45 * MAX_SPEED);
  expect(half).toBeLessThan(0.55 * MAX_SPEED);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('PD8: the pointer over the sticky header scrolls up, and the drop is at the first item below the header', async ({ page }) => {
  await openHarness(page, { clock: true });
  await scrollTo(page, 1200);
  const start = await page.evaluate(() => {
    const li = Array.from(document.querySelectorAll('#list li')).find((it) => it.getBoundingClientRect().top > 250);
    return li.getAttribute('data-id');
  });
  const p = await grab(page, handleOf(page, start));
  await page.mouse.move(p.x + 40, 40, { steps: 5 });
  const y0 = await page.evaluate(() => window.scrollY);
  await page.clock.runFor(500);
  const y1 = await page.evaluate(() => window.scrollY);
  expect(y0 - y1, 'scrolled up at about the full speed').toBeGreaterThan(0.8 * MAX_SPEED * 0.5);
  expect(y1, 'and the document is still scrolled').toBeGreaterThan(0);
  const expectedFirst = await page.evaluate((src) => {
    const band = document.querySelector('.h-head').getBoundingClientRect().bottom;
    const items = Array.from(document.querySelectorAll('#list li')).filter((li) => li.getAttribute('data-id') !== src);
    const first = items.find((li) => { const r = li.getBoundingClientRect(); return band < r.top + r.height / 2; });
    return first.getAttribute('data-id');
  }, start);
  await page.mouse.up();
  const drop = (await logOf(page)).find((r) => r.at === 'drop');
  expect(drop.place.before[0], 'the first item whose middle is strictly below the header').toBe(expectedFirst);

  // held over the header, the page reaches the top and the drag stays alive
  await scrollTo(page, 700);
  const next = await page.evaluate(() => Array.from(document.querySelectorAll('#list li')).find((it) => it.getBoundingClientRect().top > 250).getAttribute('data-id'));
  const q = await grab(page, handleOf(page, next));
  await page.mouse.move(q.x + 40, 40, { steps: 5 });
  await page.clock.runFor(2000);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect((await stateOf(page)).list, 'the drag is still alive at the top').toBe('dragging');
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('PD9: a refused press reports once, shows nothing, selects nothing and swallows its click', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  await page.evaluate(() => window.__drag.lock('h05', true));
  const item8 = await boxOf(itemOf(page, 'h08'));
  const p = await grab(page, handleOf(page, 'h05'));
  const to = { x: item8.x + 100, y: item8.y + 20 };
  await expectInBand(page, [to.y]);
  for (let i = 1; i <= 6; i += 1) {
    await page.mouse.move(p.x + ((to.x - p.x) * i) / 6, p.y + ((to.y - p.y) * i) / 6);
    expect(await collapsed(page), `no text is selected after step ${i}`).toBe(true);
  }
  expect((await logOf(page)).filter((r) => r.at === 'refuse')).toEqual([{ at: 'refuse', engine: 'list', id: 'h05', reason: 'Locked in the harness' }]);
  await expect(ghostOf(page)).toHaveCount(0);
  await expect(lineOf(page)).toBeHidden();
  await page.mouse.up();
  expect(await clicksOf(page), 'the release\'s click is swallowed').toEqual(NO_CLICKS);

  const n = (await logOf(page)).length;
  await handleOf(page, 'h05').click();
  expect((await logOf(page)).length, 'a click on the handle reports nothing').toBe(n);
  expect((await clicksOf(page)).handle, 'and reaches the page').toBe(1);
});

test('PD10: a redraw under the drag ends it with removed', async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x + 40, p.y + 100, { steps: 4 });
  await expect(ghostOf(page)).toHaveCount(1);
  await page.evaluate(() => window.__drag.rerender());
  await page.mouse.move(p.x + 40, p.y + 120);
  await expect.poll(() => logOf(page).then((l) => l.at(-1))).toMatchObject({ at: 'end', dropped: false, reason: 'removed' });
  await expect(ghostOf(page)).toHaveCount(0);
  await expect(lineOf(page)).toHaveCount(0);
  await page.mouse.up();
  // No claim about the release's click here: the redraw detached the element that was pressed, so the browser fires no click on any release and
  // the swallower couldn't be told from its absence (review C5-3). The unit tests hold the swallowed click of a `removed` end, PD4 and PD15 the e2e one.
  expect((await logOf(page)).some((r) => r.at === 'drop')).toBe(false);
});

test('PD11: a modal dialog opened mid-drag ends it with dialog', async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x + 40, p.y + 100, { steps: 4 });
  await expect(ghostOf(page)).toHaveCount(1);
  await page.evaluate(() => window.__drag.openModal());
  await page.mouse.move(p.x + 40, p.y + 120);
  await expect.poll(() => logOf(page).then((l) => l.at(-1))).toMatchObject({ at: 'end', dropped: false, reason: 'dialog' });
  await expect(ghostOf(page)).toHaveCount(0);
  await page.evaluate(() => window.__drag.closeModal());
  await page.mouse.up();
});

test('PD12: the cells: one drop cell at a time, the ghost beside the pointer, chips with an image or a link', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page, { clock: true });
  // the page's 400 px of room is enough for the middle of the viewport; this test also scrolls a row of cells under the header
  await page.evaluate(() => document.querySelector('.h-spacer').style.setProperty('height', '1500px'));
  await scrollGridMiddle(page);
  await grab(page, chipOf(page, 'c1'));
  const day12 = center(await boxOf(cellOf(page, 12)));
  await expectInBand(page, [day12.y]);
  await page.mouse.move(day12.x, day12.y, { steps: 6 });
  await expect(page.locator('[data-drop-target]')).toHaveCount(1);
  await expect(cellOf(page, 12)).toHaveAttribute('data-drop-target', '');
  const ghost = ghostOf(page);
  await expect(ghost).toHaveCount(1);
  await expect(ghost).toHaveAttribute('data-drag-mode', 'cells');
  const pos = await ghost.evaluate((g) => ({ left: parseFloat(getComputedStyle(g).left), top: parseFloat(getComputedStyle(g).top), transform: getComputedStyle(g).transform }));
  expect(Math.abs(pos.left - (day12.x + 10))).toBeLessThanOrEqual(1);
  expect(Math.abs(pos.top - (day12.y + 10))).toBeLessThanOrEqual(1);
  expect(pos.transform, 'the cell ghost is tilted').not.toBe('none');

  // the 6 px gap between day 12 and day 13: no cell
  const c12 = await boxOf(cellOf(page, 12));
  await page.mouse.move(c12.x + c12.width + 3, day12.y, { steps: 2 });
  await expect(page.locator('[data-drop-target]')).toHaveCount(0);
  // a row of cells under the sticky header: no cell (the point is above the band)
  await page.evaluate(() => {
    const r = document.querySelector('#cells .h-cell[data-day="12"]').getBoundingClientRect();
    window.scrollBy(0, r.top - 10);
  });
  const under = await boxOf(cellOf(page, 12));
  expect(under.y).toBeLessThan(40);
  expect(under.y + under.height).toBeGreaterThan(40);
  await page.mouse.move(day12.x, 40, { steps: 2 });
  await expect(page.locator('[data-drop-target]'), 'a cell under the sticky header is no target').toHaveCount(0);
  // back over day 12 and release
  await page.evaluate(() => window.scrollBy(0, -400));
  const again = center(await boxOf(cellOf(page, 12)));
  await expectInBand(page, [again.y]);
  await page.mouse.move(again.x, again.y, { steps: 4 });
  await expect(cellOf(page, 12)).toHaveAttribute('data-drop-target', '');
  await page.mouse.up();
  const log = await logOf(page);
  expect(log.find((r) => r.at === 'drop')).toMatchObject({ engine: 'cells', id: 'c1', day: 12 });
  expect((await page.evaluate(() => window.__drag.chips())).c1).toBe(12);

  // c2 holds an image and a link: a native drag would start from either; pressed at each, it drags like the rest
  for (const [part, day] of [['img', 24], ['a', 25]]) {
    await scrollGridMiddle(page);
    const press = center(await boxOf(chipOf(page, 'c2').locator(part)));
    const target = center(await boxOf(cellOf(page, day)));
    await expectInBand(page, [press.y, target.y]);
    await page.mouse.move(press.x, press.y);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await expect(cellOf(page, day)).toHaveAttribute('data-drop-target', '');
    await page.mouse.up();
    const ends = (await logOf(page)).filter((r) => r.at === 'end' && r.id === 'c2');
    expect(ends.at(-1), `a press on the ${part} ends in a drop`).toMatchObject({ dropped: true, reason: 'drop' });
    expect((await page.evaluate(() => window.__drag.chips())).c2).toBe(day);
  }
});

test('PD13: blur ends a drag; a right button or a Ctrl press starts nothing', async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x + 40, p.y + 100, { steps: 4 });
  await expect(ghostOf(page)).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect.poll(() => logOf(page).then((l) => l.at(-1))).toMatchObject({ at: 'end', dropped: false, reason: 'blur' });
  await page.mouse.up();

  const q = center(await boxOf(handleOf(page, 'h04')));
  await page.mouse.move(q.x, q.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(q.x, q.y + 40, { steps: 3 });
  expect((await stateOf(page)).list, 'a right button press starts nothing').toBe('idle');
  await page.mouse.up({ button: 'right' });

  await page.keyboard.down('Control');
  await page.mouse.down();
  await page.mouse.move(q.x, q.y + 40, { steps: 3 });
  expect((await stateOf(page)).list, 'a Ctrl press starts nothing').toBe('idle');
  await page.mouse.up();
  await page.keyboard.up('Control');
  expect((await logOf(page)).filter((r) => r.at === 'start').length).toBe(1);
});

test('PD14: under forced colors the line and the ghost are still drawn', async ({ page }) => {
  await openHarness(page);
  await page.emulateMedia({ forcedColors: 'active' });
  await scrollTo(page, 0);
  const item7 = await boxOf(itemOf(page, 'h07'));
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x + 40, gapBefore(item7), { steps: 6 });
  await expect(lineOf(page)).toBeVisible();
  // Forced colors already turns a plain background into the opaque Canvas colour, so "not transparent" holds without the rule (review C5-2):
  // the line must be the Highlight system colour, which a probe with the same two declarations shows, and not Canvas.
  const colours = await lineOf(page).evaluate((l) => {
    const colourOf = (value) => {
      const probe = document.createElement('div');
      probe.style.setProperty('forced-color-adjust', 'none');
      probe.style.setProperty('background', value);
      document.body.append(probe);
      const c = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return c;
    };
    return { line: getComputedStyle(l).backgroundColor, highlight: colourOf('Highlight'), canvas: colourOf('Canvas') };
  });
  expect(colours.highlight, 'the probe sees two different system colours').not.toBe(colours.canvas);
  expect(colours.line, 'the line is not Canvas, the colour of the page').not.toBe(colours.canvas);
  expect(colours.line, 'the line is Highlight').toBe(colours.highlight);
  expect(await ghostOf(page).evaluate((g) => getComputedStyle(g).outlineStyle), 'the ghost has an outline').toBe('solid');
  await page.mouse.up();
});

test('PD15: two engines: one drag at a time, and a destroyed engine\'s held pointer blocks every press until its release', async ({ page }) => {
  await openHarness(page);
  await scrollTo(page, 0);
  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x + 40, p.y + 100, { steps: 4 });
  expect(await page.evaluate(() => ({ list: window.__drag.list.state(), cells: window.__drag.cells.state(), cancelled: window.__drag.cells.cancel(), active: window.__drag.dragActive() })))
    .toEqual({ list: 'dragging', cells: 'idle', cancelled: false, active: true });
  await page.evaluate(() => window.__drag.list.destroy());
  expect((await logOf(page)).at(-1)).toMatchObject({ at: 'end', engine: 'list', dropped: false, reason: 'destroyed' });
  expect(await page.evaluate(() => window.__drag.dragActive())).toBe(false);
  // a press of another pointer on a chip, before the release: the held pointer blocks it
  await page.evaluate(() => {
    const chip = document.querySelector('#cells .h-chip[data-id="c1"]');
    const r = chip.getBoundingClientRect();
    chip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons: 1, clientX: r.left + 2, clientY: r.top + 2 }));
  });
  expect((await stateOf(page)).cells, 'the held pointer blocks a press of another engine').toBe('idle');
  await page.mouse.up();
  expect(await clicksOf(page), 'the release swallows its click').toEqual(NO_CLICKS);
  const n = (await logOf(page)).length;
  const q = await grab(page, handleOf(page, 'h04'));
  await page.mouse.move(q.x, q.y + 60, { steps: 4 });
  await page.mouse.up();
  expect((await logOf(page)).length, 'a destroyed engine starts nothing').toBe(n);
});

test('PD16: the line at the list\'s two ends sits in the gap outside the first and the last item, also when the source is next to that end', async ({ page }) => {
  // The engine takes the end gap from the full target list: without the source in it, the gap of item 2's neighbours would be 64 px (review U5-2).
  await openHarness(page);
  await scrollTo(page, 0);
  const first = await boxOf(itemOf(page, 'h01'));
  const p = await grab(page, handleOf(page, 'h02'));
  await expectInBand(page, [first.y + 5]);
  await page.mouse.move(p.x + 20, p.y - 30, { steps: 4 });
  await page.mouse.move(first.x + 100, first.y + 5, { steps: 4 });
  await expect(lineOf(page)).toBeVisible();
  let line = await boxOf(lineOf(page));
  expect(Math.abs(line.y + line.height / 2 - (first.y - 4)), 'the line is half a gap above the first item (source: the second)').toBeLessThanOrEqual(1);
  await page.mouse.up();
  expect((await logOf(page)).at(-1)).toMatchObject({ at: 'end', reason: 'drop' });
  expect((await page.evaluate(() => window.__drag.order())).slice(0, 3)).toEqual(['h02', 'h01', 'h03']);

  // the last end: the second-last item to below the last one, which is put in the middle of the viewport
  await page.evaluate(() => document.querySelector('#list li[data-id="h40"]').scrollIntoView({ block: 'center' }));
  await expect.poll(() => page.evaluate(() => {
    const r = document.querySelector('#list li[data-id="h40"]').getBoundingClientRect();
    return Math.abs(r.top + r.height / 2 - window.innerHeight / 2) < 2;
  })).toBe(true);
  const last = await boxOf(itemOf(page, 'h40'));
  const q = await grab(page, handleOf(page, 'h39'));
  await expectInBand(page, [last.y + last.height - 5]);
  await page.mouse.move(q.x + 20, q.y + 30, { steps: 4 });
  await page.mouse.move(last.x + 100, last.y + last.height - 5, { steps: 4 });
  await expect(lineOf(page)).toBeVisible();
  line = await boxOf(lineOf(page));
  expect(Math.abs(line.y + line.height / 2 - (last.y + last.height + 4)), 'the line is half a gap below the last item (source: the second-last)').toBeLessThanOrEqual(1);
  await page.mouse.up();
  expect((await page.evaluate(() => window.__drag.order())).slice(-2)).toEqual(['h40', 'h39']);
});

test('PD17: a card rule of the same kind cannot flatten the ghost: its shadow, opacity and stacking are the sheet\'s', async ({ page }) => {
  // The ghost keeps the item's classes, so a later sheet's `li.h-item { box-shadow; opacity; z-index }` competes with the ghost's look (review U5-3).
  // The list's ghost has --popover-shadow, the chip's --card-shadow (the popover shadow under a small chip is a smudge far below it).
  await openHarness(page);
  await page.addStyleTag({ content: 'li.h-item, .h-chip { box-shadow: 0 0 0 9px #f0f; opacity: 0.5; z-index: 3; }' });
  await scrollTo(page, 0);
  const shadowOf = (token) => page.evaluate((t) => {
    const probe = document.createElement('div');
    probe.style.boxShadow = `var(${t})`;
    document.body.append(probe);
    const v = getComputedStyle(probe).boxShadow;
    probe.remove();
    return v;
  }, token);
  const look = () => ghostOf(page).evaluate((g) => { const c = getComputedStyle(g); return { shadow: c.boxShadow, opacity: c.opacity, zIndex: c.zIndex, events: c.pointerEvents }; });
  const popover = await shadowOf('--popover-shadow');
  const card = await shadowOf('--card-shadow');
  expect(popover, 'the two tokens differ, so the test can tell them apart').not.toBe(card);

  const p = await grab(page, handleOf(page, 'h03'));
  await page.mouse.move(p.x + 10, p.y + 80, { steps: 4 });
  await expect(ghostOf(page)).toHaveCount(1);
  expect(await look(), 'the list ghost').toEqual({ shadow: popover, opacity: '0.95', zIndex: '700', events: 'none' });
  await page.mouse.up();

  await scrollGridMiddle(page);
  const cell = await boxOf(cellOf(page, '20'));
  await grab(page, chipOf(page, 'c1'));
  await page.mouse.move(cell.x + 20, cell.y + 20, { steps: 4 });
  await expect(ghostOf(page)).toHaveCount(1);
  expect(await look(), 'the chip ghost').toEqual({ shadow: card, opacity: '0.95', zIndex: '700', events: 'none' });
  await page.mouse.up();
});

// ---------- touch (the mobile project, CDP) ----------

const TOUCH_ONLY = 'CDP touch runs in the mobile project (hasTouch)';

/** Runs `body(touch)` with a touch session, detached at the end. */
async function withTouch(page, body) {
  const touch = await openTouch(page);
  try {
    await body(touch);
  } finally {
    await touch.cancel().catch(() => {});
    await touch.detach().catch(() => {});
  }
}

test('PT1: a touch drag of a handle drops the item and the page does not scroll', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', TOUCH_ONLY);
  await openHarness(page);
  await scrollTo(page, 0);
  const item7 = await boxOf(itemOf(page, 'h07'));
  const p = center(await boxOf(handleOf(page, 'h03')));
  const to = { x: p.x + 40, y: gapBefore(item7) };
  await expectInBand(page, [p.y, to.y]);
  await withTouch(page, async (touch) => {
    await touch.down(p.x, p.y);
    await touch.move(to.x, to.y, { steps: 5 });
    await expect(ghostOf(page)).toHaveCount(1);
    await expect(lineOf(page)).toBeVisible();
    expect(await page.evaluate(() => window.scrollY), 'the handle\'s touch-action keeps the page still').toBe(0);
    await touch.up();
    await expect(ghostOf(page)).toHaveCount(0);
    expect(await clicksOf(page), 'no click after a touch drag').toEqual(NO_CLICKS);
  });
  const log = await logOf(page);
  expect(log.map((r) => r.at)).toEqual(['start', 'drop', 'end']);
  expect(log[1].slot).toBe(5);
  expect(log[2]).toMatchObject({ dropped: true, reason: 'drop' });
});

test('PT2: nine pixels is a tap, ten a drag, and a cancel ends it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', TOUCH_ONLY);
  await openHarness(page);
  await scrollTo(page, 0);
  const p = center(await boxOf(handleOf(page, 'h03')));
  await expectInBand(page, [p.y]);
  await withTouch(page, async (touch) => {
    await touch.down(p.x, p.y);
    await touch.move(p.x, p.y + 9);
    await touch.up();
    expect(await logOf(page), 'nine pixels reports nothing').toEqual([]);
    expect(await stateOf(page)).toEqual({ list: 'idle', cells: 'idle' });

    // the click of a press under the threshold reaches the page (the nine pixels' own click, if the browser makes one, is not counted here)
    const before = (await clicksOf(page)).handle;
    await touch.down(p.x, p.y);
    await touch.up();
    await expect.poll(async () => (await clicksOf(page)).handle, { message: 'a tap is one click on the handle' }).toBe(before + 1);
    expect(await logOf(page)).toEqual([]);

    await touch.down(p.x, p.y);
    await touch.move(p.x, p.y + 10);
    await expect.poll(() => stateOf(page).then((s) => s.list)).toBe('dragging');
    await touch.cancel();
  });
  await expect.poll(() => logOf(page).then((l) => l.at(-1))).toMatchObject({ at: 'end', dropped: false, reason: 'pointercancel' });
  expect((await logOf(page)).some((r) => r.at === 'drop')).toBe(false);
});

test('PT2b: no click leaks after a touch release, 40 times', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', TOUCH_ONLY);
  test.setTimeout(120_000);
  await openHarness(page);
  await scrollTo(page, 0);
  await page.evaluate(() => window.__drag.lock('h05', true));
  const same = center(await boxOf(handleOf(page, 'h04')));
  const refused = center(await boxOf(handleOf(page, 'h05')));
  await expectInBand(page, [same.y, same.y + 14, refused.y, refused.y + 14]);
  await withTouch(page, async (touch) => {
    for (let i = 0; i < 20; i += 1) {
      await touch.down(same.x, same.y);
      await touch.move(same.x, same.y + 14, { steps: 2 });
      await touch.up();
      await page.waitForTimeout(200);
    }
    for (let i = 0; i < 20; i += 1) {
      await touch.down(refused.x, refused.y);
      await touch.move(refused.x, refused.y + 14, { steps: 2 });
      await touch.up();
      await page.waitForTimeout(200);
    }
  });
  const log = await logOf(page);
  expect(log.filter((r) => r.at === 'end' && r.reason === 'same-place').length, 'each of the 20 drags ended same-place').toBe(20);
  expect(log.filter((r) => r.at === 'refuse').length, 'each of the 20 refused presses reported').toBe(20);
  expect(await clicksOf(page), 'no click reached the page').toEqual(NO_CLICKS);
});

test('PT3: a touch held at the bottom edge scrolls the page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', TOUCH_ONLY);
  await openHarness(page, { clock: true });
  await scrollTo(page, 0);
  const H = await page.evaluate(() => window.innerHeight);
  const fold = await belowFold(page);
  const item2 = await boxOf(itemOf(page, 'h02'));
  const p = center(await boxOf(handleOf(page, 'h02')));
  await withTouch(page, async (touch) => {
    await touch.down(p.x, p.y);
    await touch.move(p.x + 40, H - 1, { steps: 5 });
    // Chromium hands a touch move to the page with the next frame, which the fake clock doesn't drive: wait for the ghost to be at the last point
    await expect.poll(async () => (await boxOf(ghostOf(page))).y, { message: 'the last touch move reached the page' }).toBeCloseTo(H - 1 - (p.y - item2.y), 0);
    const y0 = await page.evaluate(() => window.scrollY);
    await page.clock.runFor(1000);
    const moved = (await page.evaluate(() => window.scrollY)) - y0;
    const full = (MAX_SPEED * 63) / 64;
    expect(moved).toBeGreaterThan(0.9 * full);
    expect(moved).toBeLessThan(1.05 * full);
    await touch.up();
  });
  const drop = (await logOf(page)).find((r) => r.at === 'drop');
  expect(fold, 'the drop is at an item that was below the fold').toContain(drop.place.before[0]);
});

test('PT4: a touch drag moves a chip, and Esc from the keyboard cancels one', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', TOUCH_ONLY);
  await openHarness(page);
  await scrollGridMiddle(page);
  const from = center(await boxOf(chipOf(page, 'c3')));
  const to = center(await boxOf(cellOf(page, 20)));
  const other = center(await boxOf(cellOf(page, 22)));
  await expectInBand(page, [from.y, to.y, other.y]);
  await withTouch(page, async (touch) => {
    await touch.down(from.x, from.y);
    await touch.move(to.x, to.y, { steps: 5 });
    await expect(cellOf(page, 20)).toHaveAttribute('data-drop-target', '');
    await touch.up();
    expect((await page.evaluate(() => window.__drag.chips())).c3).toBe(20);

    const again = center(await boxOf(chipOf(page, 'c3')));
    await touch.down(again.x, again.y);
    await touch.move(other.x, other.y, { steps: 5 });
    await expect(ghostOf(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(ghostOf(page)).toHaveCount(0);
    await touch.up();
  });
  const log = await logOf(page);
  expect(log.at(-1)).toMatchObject({ at: 'end', dropped: false, reason: 'escape' });
  expect((await page.evaluate(() => window.__drag.chips())).c3, 'the cancelled drag moved nothing').toBe(20);
});
