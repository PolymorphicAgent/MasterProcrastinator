// The new app's shell at `/` (v1.3.2): the header, the progress strip, the toolbar row, the F3 column, the title in its reserved slot,
// the theme mode and Force Dark (basic), and the date in the strip. Real-mode tests (no isolation fixture: real storage is the point; the
// preview's own shell test is shell-preview.spec.js). Every test runs after ready, with `guard()` and no allowance.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   1   the glitch span without aria-hidden (the heading's name doubles); the footer text changed; `.glitch-layer` without user-select
//   2   events counted in x / y; completed items counted in Active; `render` not wired to the store's change event
//   3   `--col: 760px` (mobile overflows); `.rail { display: block; }`; the 380 px title rule removed (320 px overflows);
//       v1.5.0: `#calendar { width: var(--col) }` or without `justify-self: center`; (1) the switch moved after `.b-tools`;
//       v1.5.3: (1, 3) rail.css without its 1200 px block (the column alone, no rail); (1) the block open at load; (3) the tracks under `[data-view="list"]`
//       (the column moves at the switch), `#calendar` without `justify-self: start` in the 1200 px block
//   4   `.title-slot { width: 15ch; }`
//   4b  the viewport bound dropped from --title-size (the title is wider than its slot at 150%)
//   4c  the keyframe's `to { width: 21ch; }` back (Firefox and WebKit: the title is wider than the slot)
//   5   the reduced-motion block dropped
//   every test (v1.3.3): `seedSeen` dropped from `openReady`, 4c or 8 (the first-load plan is About, not `seen`, and a dialog opens)
//   6   the meta not updated; the light rule's `color-scheme: light`; a toggle that also writes `mp.theme` (v1.3.3: the stored-keys comparison fails);
//       a toggle that stores nothing, or that stores the other id (the poll for `hw.mp_active_theme_v1` fails); `mp.settings` without the two
//       remembered ids
//   7   `:root`'s `color-scheme: normal`; (forcedark, v1.6.1) 🌗 toggling while dark colors are forced (the pick is stored, no toast)
//   8   `startToday` without the re-arm at midnight (the last step stays Sat, Dec 5)
//   10  `onMore` without the `isMenuOpen` toggle (the second click leaves the menu open); `onNew` opening no dialog (v1.3.7); `onSettings` opening nothing
//       (v1.3.3: the dialog's role and name fail); the menu's Settings item opening nothing; the dialog not closed by Esc; the focus not back on
//       the opener

import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { classicPath } from '../../helpers/paths.js';
import { readLocal } from '../../helpers/seed.js';
import { addItem, firstLoadOf, noWebGL, pixelAt, rail, RECORDED_BOXES, seedApp, seedList, seedSeen, showCalendar, taskDialog, untestable, waitBooted } from './support.js';

// v1.3.4: no WebGL in this spec (tests/unit/app-webgl.test.js): the particle field is not its subject, a fake clock would step a running
// field once per frame, and every test here then also shows that a page without WebGL logs and throws nothing (guard()).
test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load)";
const MIDNIGHT = [11, 18, 32];
const SOFT_LIGHT = [246, 247, 251];

/**
 * A fresh profile (the test's own empty context) with the seen keys (no first-load dialog opens, v1.3.3), opened at `/` and waited until
 * ready. `clear: false`: a test that seeded its profile first (test 2's `seedApp`) keeps it.
 */
async function openReady(page) {
  await seedSeen(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expectNoFirstLoadDialog(page);
}

/** The seen keys keep the first-load dialogs away: the plan says `seen` and nothing is open (a shown dialog would hold this promise until it closed). */
async function expectNoFirstLoadDialog(page) {
  expect(await firstLoadOf(page), 'no first-load dialog').toEqual({ shown: null, why: 'seen', saved: null });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
}

/** Classic's footer span, from index.html: its HTML and its text. */
function classicFooter() {
  const m = fs.readFileSync(classicPath('index.html'), 'utf8').match(/<footer class="app-footer">\s*(<span>[\s\S]*?<\/span>)/);
  if (m === null) throw new Error("classic's footer span not found in index.html");
  return { html: m[1], text: m[1].replace(/<[^>]*>/g, '') };
}

const near = (actual, want, tol) => Math.abs(actual - want) <= tol;
const withinTolerance = (rgb, want, tol) => rgb.every((c, i) => near(c, want[i], tol));

test('1. the shell has F3\'s parts in order @smoke', async ({ page }) => {
  await openReady(page);

  await expect(page.locator('img.logo')).toHaveAttribute('alt', '');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: 'Master Procrastinator', exact: true })).toHaveCount(1);

  const add = page.getByRole('button', { name: 'New task', exact: true });
  await expect(add).toHaveCount(1);
  await expect(add.locator('kbd')).toHaveText('N');
  await expect(page.getByRole('button', { name: 'Toggle light or dark theme', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Open settings', exact: true })).toHaveCount(1);
  const more = page.getByRole('button', { name: 'More options', exact: true });
  await expect(more).toHaveAttribute('aria-haspopup', 'menu');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  // v1.4.0: the toolbar's tools are ＋ Event and ⋯, in that order, both in static markup (no layout shift when the page gets ready)
  const addEvent = page.getByRole('button', { name: 'New event', exact: true });
  await expect(addEvent).toHaveCount(1);
  await expect(addEvent).toHaveText('＋ Event');
  await expect(addEvent).toHaveAttribute('id', 'event-button');
  // Changes on purpose in v1.4.3: the toolbar's tools are 🔍 Search (hidden until Settings turns it on), ☑ Select, ＋ Event and ⋯; Search and Select are in the static
  // markup too (the button texts are read from the DOM: the hidden Search button has none to see)
  await expect(page.locator('.b-tools > button')).toHaveText(['🔍 Search', '☑ Select', '＋ Event', '⋯']);
  await expect(page.locator('#search-button')).toBeHidden();
  const select = page.getByRole('button', { name: 'Select items', exact: true });
  await expect(select).toHaveCount(1);
  await expect(select).toHaveAttribute('id', 'select-button');
  await expect(select).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => document.querySelector('#select-button').compareDocumentPosition(document.querySelector('#event-button')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  expect(await page.evaluate(() => document.querySelector('#event-button').compareDocumentPosition(document.querySelector('#more-button')) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();

  // Changes on purpose in v1.5.0: the toolbar row is Active (n), the List | Calendar switch and the tools, in that order; the switch is static markup too
  expect(await page.locator('.b-toolbar > *').evaluateAll((els) => els.map((el) => el.id || el.className || el.tagName))).toEqual(['H2', 'view-switch', 'b-tools']);
  const views = page.getByRole('group', { name: 'View', exact: true }).getByRole('button');
  await expect(views).toHaveText(['List', 'Calendar']);
  await expect(views.nth(0)).toHaveAttribute('aria-pressed', 'true');
  await expect(views.nth(1)).toHaveAttribute('aria-pressed', 'false');

  await expect(page.locator('#progress-text')).toHaveText('0 / 0 done');
  await expect(page.locator('#active-count')).toHaveText('0');
  expect(await page.locator('#progress-fill').evaluate((el) => el.style.width)).toBe('0%');
  expect(await page.locator('#top-progress-fill').evaluate((el) => el.style.width)).toBe('0%');
  await expect(page.locator('#progress-bar')).toHaveAttribute('aria-valuetext', '0 of 0 tasks done');

  // the order in the document: header, strip, toolbar, status line, footer
  const order = await page.evaluate(() => {
    const parts = ['.app-header', '.b-strip', '.b-toolbar', '#app-status', '.app-footer'].map((s) => document.querySelector(s));
    return parts.map((el, i) => (i === 0 ? true : Boolean(parts[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)));
  });
  expect(order).toEqual([true, true, true, true, true]);

  const classic = classicFooter();
  await expect(page.locator('.app-footer > span').first()).toHaveText(classic.text);
  const links = page.locator('.app-footer > span').first().locator('a');
  await expect(links).toHaveCount(3);
  for (let i = 0; i < 3; i++) await expect(links.nth(i)).toHaveAttribute('target', '_blank');
  // Changes on purpose in v1.3.8: the footer gains its third hint, "Ctrl+S export" (Ctrl+S exports from anywhere)
  // Changes on purpose in v1.9.0: Send feedback starts the hints
  await expect(page.locator('.app-footer .sub')).toHaveText('Send feedback • N new task • Ctrl+S export • Esc close');

  // Changes on purpose in v1.5.3: from 1200 px the rail stands right of the column; below that width it is hidden and the closed block stands above the list
  const wide = page.viewportSize().width >= 1200;
  const fold = page.locator('details.rail-fold');
  expect(await page.locator('aside.rail').evaluate((el) => getComputedStyle(el).display)).toBe(wide ? 'block' : 'none');
  if (wide) await expect(fold).toBeHidden();
  else {
    await expect(fold.locator(':scope > summary')).toHaveText('Upcoming events & this week');
    await expect(fold).not.toHaveAttribute('open');
    expect(await page.evaluate(() => document.querySelector('details.rail-fold').nextElementSibling.id), 'the block is right before the list').toBe('list');
  }
  const content = await rail(page);
  await expect(content.getByRole('heading', { level: 3 })).toHaveText(['Upcoming events next 7 days', 'This week press a day to open it']);
  await expect(content.getByText('No events in the next 7 days.', { exact: true })).toBeVisible();
  await expect(content.locator('.mwd')).toHaveCount(7);
  for (const day of await content.locator('.mwd').all()) await expect(day).toBeVisible();

  const glitch = page.locator('.glitch-layer');
  await expect(glitch).toHaveAttribute('translate', 'no');
  expect(await glitch.evaluate((el) => { const cs = getComputedStyle(el); return cs.userSelect || cs.webkitUserSelect; })).toBe('none');
});

test('2. progress and Active follow the store', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', NO_BLOB);
  const { list } = await seedApp(page, 'v2-classic-edited');
  // v1.4.0: the list is time-aware (an event that is over is past), and the fixture's events pass on 2026-12-22 15:00: pin the date
  await page.clock.setFixedTime(new Date(2026, 11, 20, 10, 0));
  await openReady(page);

  // the expected counts, from the fixture's list by the brief's rules, never from the page
  const objects = list.filter((x) => x !== null && typeof x === 'object' && !Array.isArray(x));
  const isTask = (x) => x.kind !== 'event';
  const completed = (x) => x.completed === true;
  // v1.4.0: Active is neither a completed task nor a past event (a dismissed event is past; none is over at the fixed clock)
  const expectCounts = (items) => {
    const tasks = items.filter(isTask).length;
    const done = items.filter((x) => isTask(x) && completed(x)).length;
    return { tasks, done, active: items.filter((x) => !completed(x)).length, percent: tasks === 0 ? 0 : (done / tasks) * 100 };
  };
  const check = async (items) => {
    const want = expectCounts(items);
    await expect(page.locator('#progress-text')).toHaveText(`${want.done} / ${want.tasks} done`);
    await expect(page.locator('#active-count')).toHaveText(String(want.active));
    await expect(page.locator('#progress-bar')).toHaveAttribute('aria-valuenow', String(Math.round(want.percent)));
    await expect(page.locator('#progress-bar')).toHaveAttribute('aria-valuetext', `${want.done} of ${want.tasks} tasks done`);
    for (const id of ['#progress-fill', '#top-progress-fill']) {
      await expect.poll(() => page.locator(id).evaluate((el) => parseFloat(el.style.width))).toBeCloseTo(want.percent, 5);
    }
    return want;
  };

  expect(await check(objects)).toMatchObject({ tasks: 4, done: 2, active: 5, percent: 50 });
  await expect(page.locator('#app-status')).toHaveText('Loaded 8 items.');

  expect(await addItem(page, 'shell')).toBe('written');
  const added = { title: 'shell', completed: false };
  expect(await check([...objects, added])).toMatchObject({ tasks: 5, done: 2, active: 6, percent: 40 });

  const status = await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    const id = b.store.tasks().views.find((v) => v.title === 'shell').id;
    return (await b.store.updateItem(id, { completed: true })).status;
  });
  expect(status).toBe('written');
  expect(await check([...objects, { ...added, completed: true }])).toMatchObject({ tasks: 5, done: 3, active: 5, percent: 60 });

  // v1.4.0: an event is in Active and never in x / y; its Dismiss takes it out of Active and leaves x / y alone
  const eventStatus = await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    return (await b.store.addItem({ title: 'an event', kind: 'event', due: '2026-12-25' })).status;
  });
  expect(eventStatus).toBe('written');
  const doneItems = [...objects, { ...added, completed: true }];
  expect(await check([...doneItems, { title: 'an event', kind: 'event', completed: false }])).toMatchObject({ tasks: 5, done: 3, active: 6 });
  const dismissed = await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    const id = b.store.tasks().views.find((v) => v.title === 'an event').id;
    return (await b.store.updateItem(id, { completed: true })).status;
  });
  expect(dismissed).toBe('written');
  expect(await check([...doneItems, { title: 'an event', kind: 'event', completed: true }])).toMatchObject({ tasks: 5, done: 3, active: 5, percent: 60 });
});

// The column and the title at the project's viewport, and (in the mobile project) at 360 and 320 px.
const WIDTHS_EXTRA = [360, 320];

async function columnMetrics(page) {
  return page.evaluate((selectors) => {
    const main = document.querySelector('.f-main').getBoundingClientRect();
    const boxes = [];
    for (const selector of selectors) {
      document.querySelectorAll(selector).forEach((el, index) => {
        const r = el.getBoundingClientRect();
        boxes.push({ selector, index, left: r.left, right: r.right });
      });
    }
    return {
      innerWidth,
      clientWidth: document.documentElement.clientWidth,
      // v1.3.6: `html { scrollbar-gutter: stable }` reserves a gutter that Chromium lays the page out without (1430 of 1440), so the column is
      // centred in the page's own layout box, which is what `<html>`'s box is, not in `clientWidth`
      layoutLeft: document.documentElement.getBoundingClientRect().left,
      layoutWidth: document.documentElement.getBoundingClientRect().width,
      scrollWidth: document.documentElement.scrollWidth,
      mainWidth: main.width,
      mainLeft: main.left,
      mainRight: main.right,
      boxes,
      rail: getComputedStyle(document.querySelector('aside.rail')).display,
      railLeft: document.querySelector('aside.rail').getBoundingClientRect().left,
      railWidth: document.querySelector('aside.rail').getBoundingClientRect().width,
    };
  }, RECORDED_BOXES);
}

// Changes on purpose in v1.5.3: from 1200 px the column and the 300 px rail, 20 px apart, are centred together, in both views (the rail itself only in the list).
function expectColumn(m, label, viewportWidth, { calendar = false } = {}) {
  const wide = viewportWidth >= 1200;
  const together = m.mainWidth + (wide ? 320 : 0);
  // an emulated phone zooms out to fit a too-wide page and its innerWidth grows: the page must fit the viewport it was given
  expect(m.innerWidth, `${label}: the page grew the viewport (something is wider than the screen)`).toBe(viewportWidth);
  const want = Math.min(760, Math.max(300, 0.92 * m.innerWidth));
  expect(Math.abs(m.mainWidth - want), `${label}: .f-main is ${m.mainWidth}px, expected ${want}`).toBeLessThanOrEqual(1);
  expect(m.layoutWidth, `${label}: the layout box is the viewport less at most a 24 px gutter`).toBeGreaterThanOrEqual(m.clientWidth - 24);
  expect(Math.abs(m.mainLeft - (m.layoutLeft + (m.layoutWidth - together) / 2)), `${label}: .f-main${wide ? ' and the rail are' : ' is'} centred in the layout box`).toBeLessThanOrEqual(1);
  expect(m.rail, `${label}: the rail`).toBe(wide && !calendar ? 'block' : 'none');
  if (wide && !calendar) {
    expect(Math.abs(m.railLeft - (m.mainRight + 20)), `${label}: the rail is 20 px right of the column`).toBeLessThanOrEqual(1);
    expect(Math.abs(m.railWidth - 300), `${label}: the rail is ${m.railWidth}px`).toBeLessThanOrEqual(1);
  }
  expect(m.scrollWidth, `${label}: nothing overflows`).toBeLessThanOrEqual(m.innerWidth);
  for (const b of m.boxes) {
    expect(b.left, `${label}: ${b.selector}[${b.index}] left`).toBeGreaterThanOrEqual(-0.01);
    expect(b.right, `${label}: ${b.selector}[${b.index}] right`).toBeLessThanOrEqual(m.innerWidth + 0.01);
  }
}

// Changes on purpose in v1.5.0: the calendar alone is wider than the column (`--wide`: 1100 px, at most 94% of the viewport), centred under it.
// Changes on purpose in v1.5.3: from 1200 px it is as wide as the column and the rail together and starts at the column's left edge.
async function expectCalendarWidth(page, label) {
  const m = await page.evaluate(() => {
    const calendar = document.querySelector('#calendar').getBoundingClientRect();
    const main = document.querySelector('.f-main').getBoundingClientRect();
    return { width: calendar.width, left: calendar.left, mainWidth: main.width, mainLeft: main.left, inner: innerWidth };
  });
  const wide = m.inner >= 1200;
  const want = wide ? m.mainWidth + 320 : Math.min(1100, 0.94 * m.inner);
  expect(Math.abs(m.width - want), `${label}: #calendar is ${m.width}px, expected ${want}`).toBeLessThanOrEqual(1);
  if (wide) expect(Math.abs(m.left - m.mainLeft), `${label}: #calendar starts at the column's left edge`).toBeLessThanOrEqual(1);
  else expect(Math.abs((m.left + m.width / 2) - (m.mainLeft + m.mainWidth / 2)), `${label}: #calendar is centred under the column`).toBeLessThanOrEqual(1);
}

/** The column as it is in the list, then in the calendar (the header rows keep the same column), then back to the list. */
async function expectColumnInBothViews(page, label, width) {
  expectColumn(await columnMetrics(page), label, width);
  await showCalendar(page);
  expectColumn(await columnMetrics(page), `${label}, calendar`, width, { calendar: true });
  await expectCalendarWidth(page, `${label}, calendar`);
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.locator('#calendar')).toBeHidden();
}

test('3. the column: one width variable, centred, the rail beside it from 1200 px, no overflow', async ({ page }, testInfo) => {
  await openReady(page);
  await finishTyping(page); // the typed title is the widest thing in the header
  await expectColumnInBothViews(page, `${testInfo.project.name} viewport`, page.viewportSize().width);
  if (testInfo.project.name === 'mobile') {
    for (const width of WIDTHS_EXTRA) {
      await page.setViewportSize({ width, height: 844 });
      await expectColumnInBothViews(page, `${width} px`, width);
    }
  }
});

async function finishTyping(page) {
  await page.waitForFunction(() => document.getAnimations().some((a) => a.animationName === 'typing'));
  await page.evaluate(() => { document.getAnimations().filter((a) => a.animationName === 'typing').forEach((a) => a.finish()); });
}

async function titleMetrics(page) {
  return page.evaluate(() => {
    // The glitch layer's transform (up to 1.5 px) counts in the title's scrollWidth, so a measure taken mid-glitch is 1 px wider on a loaded
    // machine: hold the layer at the first keyframe (translate(0, 0)).
    document.getAnimations().filter((a) => a.animationName === 'glitch-color').forEach((a) => { a.pause(); a.currentTime = 0; });
    const el = document.querySelector('.typing-title');
    const slot = document.querySelector('.title-slot').getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode());
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;width:1ch;height:1px';
    el.parentElement.appendChild(probe);
    const ch = probe.getBoundingClientRect().width;
    probe.remove();
    const cursor = parseFloat(getComputedStyle(el).paddingRight);
    return {
      cursor, ch, textWidth: range.getBoundingClientRect().width, contentWidth: box.width - cursor, scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth, left: box.left, right: box.right, slotLeft: slot.left, slotRight: slot.right, viewport: document.documentElement.clientWidth,
    };
  });
}

function expectTitleWhole(t, label) {
  expect(t.cursor, `${label}: the cursor is not 3px any more: update this check`).toBe(3);
  expect(t.scrollWidth, `${label}: the title scrolls`).toBeLessThanOrEqual(t.clientWidth);
  expect(t.textWidth, `${label}: the text is wider than the title's content (clipped)`).toBeLessThanOrEqual(t.contentWidth + 1);
  expect(t.contentWidth - t.textWidth, `${label}: the title leaves 1ch or more after the last letter`).toBeLessThan(t.ch);
  expect(t.left, `${label}: inside the slot (left)`).toBeGreaterThanOrEqual(t.slotLeft - 0.5);
  expect(t.right, `${label}: inside the slot (right)`).toBeLessThanOrEqual(t.slotRight + 0.5);
  expect(t.left, `${label}: inside the viewport`).toBeGreaterThanOrEqual(0);
  expect(t.right, `${label}: inside the viewport`).toBeLessThanOrEqual(t.viewport);
}

test('4. the title is whole once typed', async ({ page }, testInfo) => {
  await openReady(page);
  await finishTyping(page);
  expectTitleWhole(await titleMetrics(page), `${testInfo.project.name} viewport`);
  if (testInfo.project.name === 'mobile') {
    for (const width of WIDTHS_EXTRA) {
      await page.setViewportSize({ width, height: 844 });
      expectTitleWhole(await titleMetrics(page), `${width} px`);
    }
  }
});

test('4b. a raised root font size shrinks the title into its slot and the page does not scroll sideways (FX2-3)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReady(page);
  await finishTyping(page);
  for (const percent of [100, 125, 150, 200]) {
    await page.evaluate((p) => { document.documentElement.style.fontSize = `${p}%`; }, percent);
    await finishTyping(page);
    const t = await titleMetrics(page);
    expectTitleWhole(t, `${percent}% root font size`);
    const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
    expect(doc.scroll, `${percent}%: the page scrolls sideways`).toBeLessThanOrEqual(doc.inner);
  }
});

test('4c. a late title font still ends the typing at the slot\'s width: the cursor sits at the last letter (FX2-4) @smoke', async ({ page }) => {
  // Firefox and WebKit resolve a `ch` in a keyframe once, with the fallback font, while the slot's own `ch` follows the font that swaps in
  // (the review's repro: the woff2 delayed 600 ms, then the typing run to its end by itself). The delay is the network's, in the route.
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.route('**/share-tech-mono-latin-400-normal.woff2', async (route) => {
    await new Promise((resolve) => { setTimeout(resolve, 800); });
    await route.continue();
  });
  await seedSeen(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expectNoFirstLoadDialog(page);
  await page.waitForFunction(() => document.fonts.check('16px "Share Tech Mono"'));
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.animationName === 'typing').map((a) => a.finished)));
  const t = await titleMetrics(page);
  expect(Math.abs(t.right - t.slotRight), 'the typed title ends at the slot\'s right edge').toBeLessThanOrEqual(0.5);
  expectTitleWhole(t, 'late font');
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('5. no title animation runs and the title is at full width from the start', async ({ page }) => {
    await openReady(page);
    const m = await page.evaluate(() => {
      const names = document.getAnimations().filter((a) => a.playState === 'running').map((a) => a.animationName).filter((n) => ['typing', 'blink', 'glitch-color'].includes(n));
      const h1 = document.querySelector('.typing-title');
      const slot = document.querySelector('.title-slot');
      return { names, h1: parseFloat(getComputedStyle(h1).width), slot: parseFloat(getComputedStyle(slot).width) };
    });
    expect(m.names).toEqual([]);
    expect(Math.abs(m.h1 - (m.slot - 3)), `the h1 is ${m.h1}px, the slot ${m.slot}px`).toBeLessThanOrEqual(0.5);
  });
});

test('6. 🌗 switches the theme mode, color-scheme follows it, and the pick is stored (B12) @smoke', async ({ page }) => {
  await openReady(page);
  const state = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    scheme: getComputedStyle(document.documentElement).colorScheme,
    meta: document.querySelector('meta[name="color-scheme"]').content,
    background: getComputedStyle(document.body).backgroundColor,
  }));
  /** Every stored key but `mp.lockGen` (the hold's receipt, adapters.js: it changes with every v2 write, as real.spec.js test 1 notes). */
  const stored = async () => {
    const { 'mp.lockGen': lockGen, ...rest } = await readLocal(page);
    void lockGen;
    return rest;
  };
  expect(await state()).toEqual({ theme: 'dark', scheme: 'dark', meta: 'dark', background: 'rgb(11, 18, 32)' });
  const before = await stored();
  const toggle = page.getByRole('button', { name: 'Toggle light or dark theme', exact: true });
  const remembered = JSON.stringify({ lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' });

  await toggle.click();
  // the page changes at once (the pick applies first, then it is stored); all three engines serialize `only light` as `light only`
  expect(await state()).toEqual({ theme: 'light', scheme: 'light only', meta: 'only light', background: 'rgb(246, 247, 251)' });
  const primary = await page.locator('#new-button').evaluate((el) => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
  expect(primary).toEqual({ color: 'rgb(255, 255, 255)', background: 'rgb(109, 40, 217)' });
  // B12: the pick is the active theme and both modes' last theme are remembered; nothing else is written
  await expect.poll(async () => (await stored())['hw.mp_active_theme_v1'], 'the first 🌗 stores the pick').toBe('soft-light');
  expect(await stored()).toEqual({ ...before, 'hw.mp_active_theme_v1': 'soft-light', 'mp.settings': remembered });

  await toggle.click();
  expect(await state()).toEqual({ theme: 'dark', scheme: 'dark', meta: 'dark', background: 'rgb(11, 18, 32)' });
  await expect.poll(async () => (await stored())['hw.mp_active_theme_v1'], 'the second 🌗 stores the pick').toBe('midnight');
  expect(await stored()).toEqual({ ...before, 'hw.mp_active_theme_v1': 'midnight', 'mp.settings': remembered });
  await expect(page.locator('.toast'), 'a stored pick says nothing').toHaveCount(0);
});

test('7. Force Dark, basic: Midnight is painted as declared; 🌗 shows Soft Light, or under forced dark says why it cannot @forcedark', async ({ page, context }, testInfo) => {
  await openReady(page);
  const corner = async () => {
    const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: h } });
    return pixelAt(context, png, 2, h - 3);
  };
  const midnight = await corner();
  expect(withinTolerance(midnight, MIDNIGHT, 3), `Midnight is painted ${midnight}`).toBe(true);

  const toggle = page.getByRole('button', { name: 'Toggle light or dark theme', exact: true });
  if (testInfo.project.name === 'forcedark') {
    // Changes on purpose in v1.6.1: forced dark would darken Soft Light, so 🌗 stores nothing, leaves Midnight on the page and says so.
    const themeKeys = async () => {
      const local = await readLocal(page);
      return [local['hw.mp_active_theme_v1'], local['mp.settings']];
    };
    const before = await themeKeys();
    await toggle.click();
    await expect(page.locator('.toast')).toContainText("Your browser is forcing dark colors on this page, so light themes can't show. 🌗 works again when it stops.");
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const still = await corner();
    expect(withinTolerance(still, MIDNIGHT, 3), `Midnight is still painted ${still}`).toBe(true);
    expect(await themeKeys(), 'no theme key was written').toEqual(before);
  } else {
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const light = await corner();
    expect(withinTolerance(light, SOFT_LIGHT, 3), `Soft Light is painted ${light}`).toBe(true);
  }
});

test.describe('the date in the strip', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('8. #today follows local midnight, twice', async ({ page }, testInfo) => {
    await seedSeen(page); // before the clock is installed: the seed page runs on the real clock
    await page.clock.install({ time: '2026-12-04T23:59:00-05:00' });
    await page.goto(REAL_URL);
    expect(await waitBooted(page)).toBe('ready');
    await expectNoFirstLoadDialog(page);
    const today = page.locator('#today');
    await expect(today).toHaveText('Fri, Dec 4');
    await page.clock.runFor(120_000);
    await expect(today).toHaveText('Sat, Dec 5'); // the first midnight timer
    // fastForward fires each due timer at most once (so the 20-minute tick runs once): only a timer that startToday re-armed at the first midnight can make this step
    await page.clock.fastForward('24:00:00');
    await expect(today).toHaveText('Sun, Dec 6');
    if (testInfo.project.name === 'mobile') await expect(today).not.toBeVisible(); // hidden at 560 px and narrower; its text is still set
  });
});

test('10. "New task" opens the New dialog (v1.3.7); the settings button and the menu open Settings @smoke', async ({ page }) => {
  await openReady(page);
  const toasts = page.locator('.toast');
  const menu = page.locator('.menu');
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  const more = page.getByRole('button', { name: 'More options', exact: true });
  const settingsButton = page.getByRole('button', { name: 'Open settings', exact: true });
  const settingsItem = page.getByRole('menuitem', { name: 'Settings', exact: true });
  const feedbackItem = page.getByRole('menuitem', { name: 'Send feedback', exact: true }); // v1.9.0
  const newButton = page.getByRole('button', { name: 'New task', exact: true });

  // "New task" opens the New dialog (v1.3.7: it said "not built yet" before) and no toast; Esc closes it with the focus back on the button; the settings
  // button opens its own dialog instead of a toast
  await newButton.click();
  await expect(taskDialog(page)).toBeVisible();
  await expect(taskDialog(page)).toHaveAccessibleName('New task');
  await expect(toasts).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(taskDialog(page)).toHaveCount(0);
  await expect(newButton, 'the focus is back on the opener').toBeFocused();
  await settingsButton.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(settingsButton, 'the focus is back on the opener').toBeFocused();

  // v1.4.0: ＋ Event opens the New event dialog with Event pressed; Esc closes it with the focus back on the button
  const eventButton = page.getByRole('button', { name: 'New event', exact: true });
  await eventButton.click();
  await expect(taskDialog(page)).toBeVisible();
  await expect(taskDialog(page)).toHaveAccessibleName('New event');
  await expect(taskDialog(page).getByRole('button', { name: 'Event', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(toasts).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(taskDialog(page)).toHaveCount(0);
  await expect(eventButton, 'the focus is back on the opener').toBeFocused();

  // the menu button, by keyboard (v1.3.8: five items, Search, Filter, Sort, Export all tasks and Settings, the first has the focus; v1.3.6 had four, without
  // Export; v1.9.0 adds Send feedback after Settings, so End reaches it and ArrowUp then Settings): Enter
  // closes the menu, the focus is back on the button, then Settings opens
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(1);
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  // Changes on purpose in v1.4.3: Select items joins the menu first (a `menuitem`: six, five before) and has the focus; "Show date created" stays the one `menuitemcheckbox`
  await expect(page.getByRole('menuitem')).toHaveCount(7); // Changes on purpose in v1.3.8: Export all tasks joins the menu (four items before); v1.9.0: Send feedback
  await expect(page.getByRole('menuitem').nth(0)).toHaveText('Select itemsmulti-select');
  await expect(page.getByRole('menuitem').nth(2)).toHaveText('Filter…by type'); // Changes on purpose in v1.4.0: the second item filters by type (the third since v1.4.3)
  await expect(page.getByRole('menuitemcheckbox')).toHaveCount(1);
  await expect(page.getByRole('menuitem', { name: /^Select items/ })).toBeFocused();
  await page.keyboard.press('End');
  await expect(feedbackItem).toBeFocused(); // Changes on purpose in v1.9.0: the last item
  await page.keyboard.press('ArrowUp');
  await expect(settingsItem).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more, 'the focus is back on the menu button').toBeFocused();

  // reopened by keyboard, Space on Settings: after the key is released the menu is gone and exactly one dialog is open (the keyup did not click the button again)
  await more.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('End');
  await expect(feedbackItem).toBeFocused(); // Changes on purpose in v1.9.0
  await page.keyboard.press('ArrowUp');
  await expect(settingsItem).toBeFocused();
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  await expect(menu).toHaveCount(0);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(more).toBeFocused();

  // Esc closes the menu with the focus on the button
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // two clicks open and close it
  await more.click();
  await expect(menu).toHaveCount(1);
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await more.click();
  await expect(menu).toHaveCount(0);
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // the menu item by click opens the dialog too
  await more.click();
  await settingsItem.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // ArrowUp on the button opens it with the last item focused
  await more.focus();
  await page.keyboard.press('ArrowUp');
  await expect(menu).toHaveCount(1);
  await expect(feedbackItem).toBeFocused(); // Changes on purpose in v1.9.0: the last item
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // ArrowDown opens it with the first (v1.4.3: "Select items", a `menuitem`; "Show date created" is the second)
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: /^Select items/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Show date created', exact: true })).toBeFocused();
});

// v2.0.0 (R1-8-1): the header is sticky, so the page keeps its height free at the top for the focus (WCAG 2.4.11), as it keeps the bulk bar's at the bottom
test('11. Shift+Tab up a long list leaves no focused control under the sticky header; a header button takes the focus without moving the page', async ({ page }) => {
  const list = Array.from({ length: 25 }, (_, i) => ({ id: `t_h${i}`, title: `Task number ${i + 1}`, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000 }));
  await seedList(page, list);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  const at = () => page.evaluate(() => {
    const el = document.activeElement;
    const header = document.querySelector('.app-header');
    const box = el.getBoundingClientRect();
    return { inHeader: header.contains(el), name: el.getAttribute('aria-label') ?? el.textContent, top: Math.round(box.top), header: Math.round(header.getBoundingClientRect().bottom) };
  });
  for (const size of [{ width: 1440, height: 900 }, { width: 720, height: 450 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    // the room is the measured header's, not the sheet's fallback, and it is not written into <html>'s own style (the theme engine's)
    await expect.poll(() => page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-room')) - Math.ceil(document.querySelector('.app-header').getBoundingClientRect().height)), { message: `${size.width}: --header-room over the header's height` }).toBe(6);
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--header-room'))).toBe('');
    await page.getByRole('button', { name: 'Send feedback', exact: true }).focus();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const under = [];
    let stops = 0;
    for (let i = 0; i < 200; i += 1) {
      await page.keyboard.press('Shift+Tab');
      const stop = await at();
      if (stop.inHeader) break;
      stops += 1;
      if (stop.top < stop.header) under.push(`${stop.name} (${stop.top}, header to ${stop.header})`);
    }
    expect(stops, `${size.width}: the walk went up the list`).toBeGreaterThan(50);
    expect(under, `${size.width}: stops under the header`).toEqual([]);
    // the header's own controls are always in view: focusing one must not scroll the page to "clear" it of the header
    await page.evaluate(() => window.scrollTo(0, 400));
    for (const name of ['New task', 'Toggle light or dark theme', 'Open settings']) {
      await page.getByRole('button', { name, exact: true }).focus();
      expect(await page.evaluate(() => window.scrollY), `${size.width}: ${name} leaves the page where it was`).toBe(400);
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => window.scrollY), `${size.width}: Tab back to ${name}`).toBe(400);
    }
  }
});
