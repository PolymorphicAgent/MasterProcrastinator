// The particle background and Settings > Appearance > Background particles (v1.3.4, the brief's item 11, Q1 to Q14; v1.6.0, Q15). Real-mode tests go to the root (`REAL_URL`)
// on seeded profiles. Q11 (the preview's own particles) retired at the switch-over (v1.3.9, item 19: no page opens the preview). This spec keeps WebGL (software, SwiftShader) except where a test says it
// runs without; the other app specs run without it (tests/unit/app-webgl.test.js). Every test calls `guard()` once, with no allowance: a console
// error, a page error, a CSP violation or a request to another origin fails it.
//
// "Nothing written" is judged with STORAGE_SPY (installed before the first navigation: every `setItem`, `removeItem` and `clear` of the page) and
// `readLocal`. A real-mode load on an empty profile writes first-load keys (`hw.schema`, the build keys, `mp.lockGen`), so the spy is read for the
// keys this version must never write: `mp.settings` before a change, and classic's three particle keys, ever.
//
// Counting frames: Q1 and Q8a install `page.clock` before the `goto` and step the field's frames with `runFor` (Playwright's clock fakes `requestAnimationFrame`),
// after `lightField` made the page show 200 points (nothing saved), so neither depends on how many 5,000-point software-WebGL frames a loaded machine draws.
//
// An engine without WebGL (Firefox and WebKit headless here may have none): a test that needs the field and finds `available: false` there takes
// the no-WebGL branch with an `untestable` annotation naming the engine. In Chromium the field must be available, or the test fails.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   Q1   `.particles` with `z-index: 0` and no `pointer-events: none` (the computed-style assertions fail, and the canvas covers the button's click);
//        the control writing its values at creation (`mp.settings` or a classic key written at load)
//   Q2   seeding only when `mp.settings` is absent (b shows 5,000 of 10,000); stored fields ignored when a classic key exists (c shows 7,000)
//   Q3   the patch without the snapshot (stored `{"particles":{"on":false}}`)
//   Q4   storing on `input` (Q4b: writes during the drag); the bubble's `left` not updated on `input` (Q4); `pointerEnded` that only syncs (Q4c)
//   Q5   `n >= 0` in `parseMax` (0 accepted)
//   Q6   Reset to 5,000 whatever Max is; a Reset that changes nothing
//   Q7   the loop started whatever the query says
//   Q8   colours read only at creation
//   Q9   the control not following classic's keys (the first step fails); Q9b: `S.particles?.refresh()` or `theme.refresh()` dropped from the real-mode `pageshow` and `visibilitychange` handlers
//   Q10  a refusal mapped to `saved`
//   Q11  retired at the switch-over
//   Q12  the `context === null` check dropped (`makeRenderer(canvas, null)` runs, three logs its own error, the reason is 'renderer')
//   Q13  no `try` around `makeRenderer` (a page error, and the boot is `failed`)
//   Q14  `.sl` without its inline padding (the panel scrolls sideways at the 1,000,000 bubble); the forced-colors block dropped
//   Q15  control.js giving the field the current theme's particles, not the shown one's (the editor's color never reaches it)
//   Q16  the loop stopped at 10,000 points (`startLoop` returning early for that count): no frame follows

import { guard } from '../../helpers/guard.js';
import { test, expect } from '@playwright/test';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { STORAGE_SPY, spyLog } from '../classic/store-support.js';
import { gotoClassic } from '../classic/ready.js';
import {
  noWebGL, openAppearance, particleControls, particlesState, seedApp, seedFixtureLocal, seedKeys, untestable, waitBooted,
} from './support.js';

guard();

const NO_WEBGL_ENGINE = (engine) => `${engine} headless made no WebGL context here, so the field's own checks run as Q12's no-WebGL branch`;
const MIDNIGHT = { h: 220, s: 0.9, l: 0.1, opacity: 0.22 };
const SEED_KEYS = ['hw.particles', 'hw.particlesCount', 'hw.particlesMax'];

/** A test with no WebGL at all: the `nowebgl` project has none of its own, every other project gets `noWebGL` on the context. */
const withoutWebGLProject = (testInfo) => testInfo.project.name !== 'nowebgl';
const isEngineWithoutGuarantee = (testInfo) => testInfo.project.name === 'firefox' || testInfo.project.name === 'webkit';

/** Seed `local` (with the seen keys), install the spy and open the root; resolves once the boot is `ready`. */
async function openReal(page, local = {}, { url = REAL_URL, fixture = null } = {}) {
  if (fixture === null) await seedKeys(page, local);
  else await seedFixtureLocal(page, fixture, { local });
  await page.addInitScript(STORAGE_SPY);
  await page.goto(url);
  expect(await waitBooted(page)).toBe('ready');
}

/** `mp.settings` as stored: the raw string or `null`. */
async function storedSettings(page) {
  return (await readLocal(page, ['mp.settings']))['mp.settings'] ?? null;
}

/** `mp.settings`' `particles` as stored, parsed (`undefined` when there is none). */
async function storedParticles(page) {
  const raw = await storedSettings(page);
  return raw === null ? undefined : JSON.parse(raw).particles;
}

/** The spy's writes of `mp.settings` and of classic's particle keys: the keys this version may write only on a user's change, and never. */
async function writesOf(page) {
  const log = await spyLog(page);
  return {
    settings: log.filter((w) => w.key === 'mp.settings'),
    classic: log.filter((w) => SEED_KEYS.includes(w.key)),
    clears: log.filter((w) => w.op === 'clear'),
  };
}

const pick = (page, key) => expect.poll(async () => (await particlesState(page))?.[key]);

/**
 * Make a frame cheap without saving anything: the page shows 200 points (`save: false`: the page's own value, nothing written). A test that counts
 * frames (a ripple's 89 steps, a wait for 40 more) must not depend on how many 5,000-point software-WebGL frames a loaded machine draws a second.
 */
async function lightField(page) {
  await page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    const b = await boot;
    await b.particles.change({ count: 200 }, { save: false });
  });
  await pick(page, 'points').toBe(200);
}

/** Open Appearance and read what the controls show. */
async function shown(dialog) {
  const c = particleControls(dialog);
  return {
    on: await c.toggle.isChecked(),
    amount: Number(await c.amount.inputValue()),
    amountMax: Number(await c.amount.getAttribute('max')),
    valuetext: await c.amount.getAttribute('aria-valuetext'),
    bubble: await dialog.locator('.particle-settings .slv').textContent(),
    slinfo: await dialog.locator('.particle-settings .slinfo span').nth(1).textContent(),
    max: Number(await c.max.inputValue()),
  };
}

/** The bubble's centre against F3's formula at the range's box, in px: how far apart, for a value of the range. */
function bubbleOffset(dialog) {
  return dialog.locator('.particle-settings .slw').evaluate((slw) => {
    const range = slw.querySelector('input[type="range"]');
    const bubble = slw.querySelector('.slv');
    const min = Number(range.min);
    const max = Number(range.max);
    const p = max <= min ? 0 : (Number(range.value) - min) / (max - min);
    const r = range.getBoundingClientRect();
    const b = bubble.getBoundingClientRect();
    return (b.left + b.width / 2) - (r.left + 8 + p * (r.width - 16));
  });
}

/** The three Q12 checks that hold wherever the field cannot be made: the page is ready, the canvas hidden, the state, the disabled controls. */
async function expectNoWebGLPage(page, { reason = 'webgl' } = {}) {
  await expect(page.locator('#particles')).toBeHidden();
  const s = await particlesState(page);
  expect(s).toMatchObject({ available: false, reason, points: 0, running: false, on: true, count: 5000, max: 10000 });
  expect(s.frames).toBe(0);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  for (const control of [c.toggle, c.amount, c.max, c.reset]) await expect(control).toBeDisabled();
  expect(await shown(dialog)).toMatchObject({ on: true, amount: 5000, amountMax: 10000, valuetext: '5,000', bubble: '5,000', slinfo: '10,000', max: 10000 });
  const note = dialog.locator('#particles-unavailable');
  await expect(note).toBeVisible();
  const words = await page.evaluate(async () => (await import('/src/ui/settings/particles.js')).PARTICLES_UNAVAILABLE);
  await expect(note).toHaveText(words);
  for (const control of [c.toggle, c.amount, c.max, c.reset]) await expect(control).toHaveAttribute('aria-describedby', /(^|\s)particles-unavailable(\s|$)/);
  await expect(c.toggle).toHaveAttribute('aria-describedby', 'particles-on-hint particles-unavailable');
  // a theme tile still picks
  const tile = dialog.locator('.theme-tile[data-theme-id="arctic-frost"]');
  await expect(tile).toHaveAttribute('aria-pressed', 'false');
  await tile.click();
  await expect(tile).toHaveAttribute('aria-pressed', 'true');
  return dialog;
}

// ----- Q1 -----

test('Q1. the field at load: shown, behind the page, running, ripples on a click, nothing written @smoke', async ({ page }, testInfo) => {
  // The page's clock is Playwright's (it also fakes requestAnimationFrame, 16 ms a frame): the ripple's 89 frames below are stepped with
  // `runFor`, not waited for, so the test does not depend on how many software-WebGL frames a loaded machine draws a second.
  await page.clock.install();
  await openReal(page);
  const first = await particlesState(page);
  if (!first.available) {
    expect(isEngineWithoutGuarantee(testInfo), 'Chromium has software WebGL here: the field must be available').toBe(true);
    untestable(testInfo, NO_WEBGL_ENGINE(testInfo.project.name));
    await expectNoWebGLPage(page);
    return;
  }

  const canvas = page.locator('#particles');
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('aria-hidden', 'true');
  await expect(canvas).toHaveAttribute('data-engine', 'three.js r149');
  const style = await canvas.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { position: cs.position, zIndex: cs.zIndex, pointerEvents: cs.pointerEvents };
  });
  expect(style).toEqual({ position: 'fixed', zIndex: '-1', pointerEvents: 'none' });
  // Changes on purpose in v1.3.6: `html { scrollbar-gutter: stable }` (styles/list.css) takes the gutter out of the layout box a fixed canvas fills
  // (1430 of 1440 in Chromium), so the canvas fills <html>'s box, which the gutter does not belong to, and its full height.
  const view = await page.evaluate(() => ({ w: document.documentElement.getBoundingClientRect().width, h: document.documentElement.clientHeight, cw: document.documentElement.clientWidth }));
  expect(view.w, 'the layout box is the viewport less at most a 24 px gutter').toBeGreaterThanOrEqual(view.cw - 24);
  const box = await canvas.boundingBox();
  expect(box).toEqual({ x: 0, y: 0, width: view.w, height: view.h });

  await pick(page, 'points').toBe(5000);
  expect(await particlesState(page)).toMatchObject({
    on: true, count: 5000, max: 10000, source: 'stored', points: 5000, running: true, colors: MIDNIGHT,
  });
  const frames0 = (await particlesState(page)).frames;
  await expect.poll(async () => (await particlesState(page)).frames, 'the loop renders frames').toBeGreaterThan(frames0);
  await lightField(page); // the default count was checked above; the ripple's 89 frames below then cost little each, whatever the machine's load

  // The canvas takes no click: the toolbar's ⋯ (not positioned, inside .f-main) opens its menu.
  await page.locator('#more-button').click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // A click on an empty part of the page adds a ripple, which lives 89 steps (0.9 a frame past 80). (The click on ⋯ made one too: let it end.)
  await page.clock.runFor(2000); // 125 frames: more than the 89 of a ripple
  expect((await particlesState(page)).ripples).toBe(0);
  const before = (await particlesState(page)).frames;
  await page.mouse.click(6, 400);
  expect((await particlesState(page)).ripples).toBe(1);
  await page.clock.runFor(2000);
  expect((await particlesState(page)).ripples).toBe(0);
  expect((await particlesState(page)).frames - before).toBeGreaterThanOrEqual(89);

  // (v1.3.6: the layout box of <html>, which the scrollbar gutter is not part of, as above)
  expect(await page.evaluate(() => document.documentElement.scrollWidth === Math.round(document.documentElement.getBoundingClientRect().width))).toBe(true);
  await page.waitForTimeout(1000); // a negative check: nothing is written later either
  expect(await storedSettings(page)).toBeNull();
  const w = await writesOf(page);
  expect(w.settings).toEqual([]);
  expect(w.classic).toEqual([]);
  expect(w.clears).toEqual([]);
  expect(await readLocal(page, SEED_KEYS)).toEqual({});
});

// ----- Q2 -----

test('Q2a. hw.particles 0 and a count of 20,000: off, Amount 20,000 of Max 20,000, nothing written', async ({ page }) => {
  await openReal(page, { 'hw.particles': '0', 'hw.particlesCount': '20000' });
  await expect(page.locator('#particles')).toBeHidden();
  expect(await particlesState(page)).toMatchObject({ on: false, count: 20000, max: 20000, source: 'stored', running: false, points: 0 });
  const dialog = await openAppearance(page);
  expect(await shown(dialog)).toEqual({ on: false, amount: 20000, amountMax: 20000, valuetext: '20,000', bubble: '20,000', slinfo: '20,000', max: 20000 });
  const w = await writesOf(page);
  expect(w.settings).toEqual([]);
  expect(w.classic).toEqual([]);
  expect(await storedSettings(page)).toBeNull();
});

test('Q2b. mp.settings with only theme fields seeds the particles from classic: 7,000 of 8,000', async ({ page }) => {
  await openReal(page, {
    'mp.settings': { lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' }, 'hw.particlesCount': '7000', 'hw.particlesMax': '8000',
  });
  await pick(page, 'count').toBe(7000);
  expect(await particlesState(page)).toMatchObject({ on: true, count: 7000, max: 8000, source: 'stored' });
  const dialog = await openAppearance(page);
  expect(await shown(dialog)).toEqual({ on: true, amount: 7000, amountMax: 8000, valuetext: '7,000', bubble: '7,000', slinfo: '8,000', max: 8000 });
  const w = await writesOf(page);
  expect(w.settings).toEqual([]);
  expect(w.classic).toEqual([]);
  expect(JSON.parse(await storedSettings(page))).toEqual({ lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' });
});

test('Q2c. a stored count wins per field: count 1,234, classic decides the rest (off, Max 10,000)', async ({ page }) => {
  await openReal(page, { 'mp.settings': { particles: { count: 1234, future: 1 } }, 'hw.particlesCount': '7000', 'hw.particles': '0' });
  expect(await particlesState(page)).toMatchObject({ on: false, count: 1234, max: 10000, source: 'stored' });
  const dialog = await openAppearance(page);
  expect(await shown(dialog)).toEqual({ on: false, amount: 1234, amountMax: 10000, valuetext: '1,234', bubble: '1,234', slinfo: '10,000', max: 10000 });
  const w = await writesOf(page);
  expect(w.settings).toEqual([]);
  expect(w.classic).toEqual([]);
  expect(JSON.parse(await storedSettings(page))).toEqual({ particles: { count: 1234, future: 1 } });
});

// ----- Q3 -----

test('Q3. the switch: off hides and stops the field, stores all three fields, survives a reload, on brings it back', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  await c.toggle.uncheck();
  await expect(page.locator('#particles')).toBeHidden();
  expect(await particlesState(page)).toMatchObject({ on: false, running: false, points: 0 });
  await expect.poll(() => storedSettings(page)).toBe('{"particles":{"on":false,"count":5000,"max":10000}}');
  expect(await readLocal(page, SEED_KEYS)).toEqual({});
  expect((await writesOf(page)).classic).toEqual([]);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.locator('#particles')).toBeHidden();
  expect(await particlesState(page)).toMatchObject({ on: false, running: false, points: 0, source: 'stored' });
  const again = await openAppearance(page);
  await expect(particleControls(again).toggle).not.toBeChecked();

  await particleControls(again).toggle.check();
  await expect(page.locator('#particles')).toBeVisible();
  await pick(page, 'points').toBe(5000);
  expect(await particlesState(page)).toMatchObject({ on: true, running: true });
  await expect.poll(() => storedSettings(page)).toBe('{"particles":{"on":true,"count":5000,"max":10000}}');
  expect((await writesOf(page)).classic).toEqual([]);
});

// ----- Q4 -----

test('Q4. Amount: the bubble, the range and the field follow, the store holds the count; the bubble sits where F3 puts it', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  const bubble = dialog.locator('.particle-settings .slv');

  await c.amount.fill('2500');
  await expect(bubble).toHaveText('2,500');
  await expect(c.amount).toHaveAttribute('aria-valuetext', '2,500');
  await pick(page, 'points').toBe(2500);
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(2500);

  for (const n of ['0', '2500', '10000']) {
    await c.amount.fill(n);
    await expect(bubble).toHaveText(Number(n).toLocaleString('en-US'));
    await expect.poll(async () => Math.abs(await bubbleOffset(dialog)), `the bubble's centre at ${n}`).toBeLessThanOrEqual(1);
  }

  await c.amount.fill('2500');
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(2500);
  await c.amount.focus();
  await c.amount.press('ArrowRight');
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(2501);

  // Only an `input` event: the bubble and its place follow at once (read in this step, before any timer or frame).
  const read = await c.amount.evaluate((range) => {
    range.value = '6000';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    const slw = range.closest('.slw');
    const bubbleEl = slw.querySelector('.slv');
    const r = range.getBoundingClientRect();
    const b = bubbleEl.getBoundingClientRect();
    const p = (6000 - Number(range.min)) / (Number(range.max) - Number(range.min));
    return { text: bubbleEl.textContent, off: (b.left + b.width / 2) - (r.left + 8 + p * (r.width - 16)), left: bubbleEl.style.left, valuetext: range.getAttribute('aria-valuetext') };
  });
  expect(read.text).toBe('6,000');
  expect(Math.abs(read.off)).toBeLessThanOrEqual(1);
  expect(read.valuetext).toBe('6,000');

  // Amount 0 stops the loop, and 100 starts it again
  await c.amount.fill('0');
  await pick(page, 'points').toBe(0);
  await pick(page, 'running').toBe(false);
  await c.amount.fill('100');
  await pick(page, 'points').toBe(100);
  await pick(page, 'running').toBe(true);
});

test('Q4b. dragging the thumb changes the field live and writes once, at the release', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', "a mouse drag under touch emulation is not a phone's touch drag; the owner checks it at CP-2a");
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  const before = (await writesOf(page)).settings.length;
  await c.amount.scrollIntoViewIfNeeded(); // at the bottom edge of the viewport the thumb is not under the pointer
  const box = await c.amount.boundingBox();
  const at = (p) => ({ x: box.x + 8 + p * (box.width - 16), y: box.y + box.height / 2 });
  const start = at(0.5);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const end = at(0.8);
  for (let i = 1; i <= 5; i++) await page.mouse.move(start.x + ((end.x - start.x) * i) / 5, end.y);
  // live: the field follows after the 150 ms debounce, with nothing stored yet
  await expect.poll(async () => (await particlesState(page)).points, 'the field follows the drag before the release').toBeGreaterThan(5000);
  const mid = Number(await c.amount.inputValue());
  expect(mid).toBeGreaterThan(7000);
  expect((await writesOf(page)).settings.length, 'no write before the release').toBe(before);
  expect(await storedSettings(page)).toBeNull();
  await page.mouse.up();
  const final = Number(await c.amount.inputValue());
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(final);
  await pick(page, 'points').toBe(final);
  expect((await writesOf(page)).settings.length, 'exactly one write after the release').toBe(before + 1);
});

test('Q4c. a drag out and back to the start value, released there: the page shows what is stored, nothing unsaved, no toast', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', "a mouse drag under touch emulation is not a phone's touch drag; the owner checks it at CP-2a");
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  const before = (await writesOf(page)).settings.length;
  await c.amount.scrollIntoViewIfNeeded();
  const box = await c.amount.boundingBox();
  const at = (p) => ({ x: box.x + 8 + p * (box.width - 16), y: box.y + box.height / 2 });
  const start = at(0.5);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const startValue = Number(await c.amount.inputValue());
  const out = at(0.25);
  for (let i = 1; i <= 5; i++) await page.mouse.move(start.x + ((out.x - start.x) * i) / 5, out.y);
  // the live apply (150 ms) puts a page-only value into the field
  await expect.poll(async () => (await particlesState(page)).points, 'the live apply ran').toBeLessThan(startValue);
  expect((await particlesState(page)).source).toBe('page');
  expect(await storedSettings(page)).toBeNull();
  for (let i = 4; i >= 0; i--) await page.mouse.move(start.x + ((out.x - start.x) * i) / 5, out.y);
  expect(Number(await c.amount.inputValue()), 'the thumb is back at the value the drag started from').toBe(startValue);
  await page.mouse.up();
  // the page goes back to the stored (seeded) value: the range, the bubble, the field and the state agree, and nothing is left unsaved
  await pick(page, 'source').toBe('stored');
  await expect(c.amount).toHaveValue(String(startValue));
  await expect(dialog.locator('.particle-settings .slv')).toHaveText('5,000');
  await pick(page, 'points').toBe(startValue);
  expect(await particlesState(page)).toMatchObject({ count: startValue, source: 'stored' });
  await page.waitForTimeout(500); // a negative check: no late live apply and no late toast
  await expect(c.amount).toHaveValue(String(startValue));
  expect(await particlesState(page)).toMatchObject({ count: startValue, source: 'stored', points: startValue });
  await expect(page.locator('.toast')).toHaveCount(0);
  expect((await writesOf(page)).settings.length, 'nothing was written').toBe(before);
  expect(await storedSettings(page)).toBeNull();
});

// ----- Q5 -----

test('Q5. Max: it clamps Amount, a raise keeps it, a bad entry puts the field back and writes nothing', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  const stored = async () => JSON.stringify(await storedParticles(page));

  await c.max.fill('3000');
  await c.max.press('Enter');
  await expect(c.max).toHaveValue('3000');
  await expect(c.amount).toHaveValue('3000');
  await expect(c.amount).toHaveAttribute('max', '3000');
  await expect(dialog.locator('.particle-settings .slinfo span').nth(1)).toHaveText('3,000');
  await expect.poll(stored).toBe('{"on":true,"count":3000,"max":3000}');

  await c.max.fill('20000');
  await c.max.press('Enter');
  await expect(c.max).toHaveValue('20000');
  await expect(c.amount).toHaveValue('3000');
  await expect(c.amount).toHaveAttribute('max', '20000');
  await expect(dialog.locator('.particle-settings .slinfo span').nth(1)).toHaveText('20,000');
  await expect.poll(stored).toBe('{"on":true,"count":3000,"max":20000}');

  const writes = (await writesOf(page)).settings.length;
  for (const bad of ['', '0', '-4', '2.5']) {
    await c.max.fill(bad);
    await c.max.press('Enter');
    await expect(c.max, `Max ${JSON.stringify(bad)} puts the field back`).toHaveValue('20000');
  }
  await page.waitForTimeout(300); // a negative check: no late write
  expect((await writesOf(page)).settings.length).toBe(writes);
  expect(await stored()).toBe('{"on":true,"count":3000,"max":20000}');

  await c.max.fill('5000000');
  await c.max.press('Enter');
  await expect(c.max).toHaveValue('1000000');
  await expect.poll(stored).toBe('{"on":true,"count":3000,"max":1000000}');
  expect((await writesOf(page)).classic).toEqual([]);
});

// ----- Q6 -----

test('Q6. Reset gives 5,000, or Max when Max is lower; the stored count is never above Max', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  const stored = async () => JSON.stringify(await storedParticles(page));

  await c.amount.fill('1234');
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(1234);
  await c.reset.click();
  await expect(c.amount).toHaveValue('5000');
  await pick(page, 'points').toBe(5000);
  await expect.poll(stored).toBe('{"on":true,"count":5000,"max":10000}');

  await c.amount.fill('1234');
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(1234);
  await c.max.fill('3000');
  await c.max.press('Enter');
  await expect.poll(stored).toBe('{"on":true,"count":1234,"max":3000}');
  await expect(c.amount).toHaveValue('1234');
  await c.reset.click();
  await expect(c.amount).toHaveValue('3000');
  await pick(page, 'points').toBe(3000);
  await expect.poll(stored).toBe('{"on":true,"count":3000,"max":3000}');
});

// ----- Q7 -----

test('Q7. reduced motion: a static field, no loop, no ripples; a change renders one frame', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  await expect.poll(async () => (await particlesState(page)).frames).toBeGreaterThanOrEqual(1);
  await expect.poll(async () => (await particlesState(page)).textured).toBe(true);
  expect(await particlesState(page)).toMatchObject({ running: false, hue: 220 });
  const frames = (await particlesState(page)).frames;
  await page.waitForTimeout(500);
  expect(await particlesState(page)).toMatchObject({ running: false, frames, hue: 220 });

  await page.mouse.click(6, 400);
  expect((await particlesState(page)).ripples).toBe(0);

  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  await c.amount.fill('1000');
  await pick(page, 'points').toBe(1000);
  await expect.poll(async () => (await particlesState(page)).frames).toBeGreaterThan(frames);
  const drawn = (await particlesState(page)).frames;
  await page.waitForTimeout(500);
  expect(await particlesState(page)).toMatchObject({ running: false, frames: drawn, points: 1000 });

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await pick(page, 'running').toBe(true);
  await expect.poll(async () => (await particlesState(page)).frames).toBeGreaterThan(drawn + 2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await pick(page, 'running').toBe(false);
});

// ----- Q8 -----

test('Q8a. the field wears the active theme: a preset from the first frame, a pick in Settings, no reset of the drift', async ({ page, context }) => {
  await page.clock.install(); // the frames after the other page's write are stepped with `runFor`, not waited for (a loaded machine draws few real ones)
  await openReal(page, { 'hw.mp_active_theme_v1': 'cyberpunk' });
  await expect.poll(async () => (await particlesState(page)).material?.opacity).toBe(0.35);
  expect(await particlesState(page)).toMatchObject({ colors: { h: 290, s: 1, l: 0.2, opacity: 0.35 } });
  await lightField(page); // the 40-frame wait below must not depend on the machine's software-WebGL throughput at 5,000 points

  const dialog = await openAppearance(page);
  await dialog.locator('.theme-tile[data-theme-id="arctic-frost"]').click();
  await expect.poll(async () => (await particlesState(page)).colors).toEqual({ h: 200, s: 0.6, l: 0.7, opacity: 0.5 });
  expect((await particlesState(page)).material.opacity).toBe(0.5);

  // Another page writes mp.settings (the theme engine and the control both hear it): the colours stay, the hue goes on from where it was.
  const other = await context.newPage();
  await noWebGL(other);
  await other.goto(REAL_URL);
  expect(await waitBooted(other)).toBe('ready');
  const first = await particlesState(page);
  await other.evaluate(() => localStorage.setItem('mp.settings', '{"lastDarkTheme":"arctic-frost","touched":1}'));
  // The control hears the write and shows what storage holds (5,000 again, source stored): make that frame cheap too, then wait.
  await expect.poll(async () => (await particlesState(page)).source, 'the control heard the write').toBe('stored');
  await lightField(page);
  await page.clock.runFor(1000); // 62 frames of fake time
  await expect.poll(async () => (await particlesState(page)).frames, 'frames after the write').toBeGreaterThan(first.frames + 40);
  const later = await particlesState(page);
  expect(later.colors).toEqual({ h: 200, s: 0.6, l: 0.7, opacity: 0.5 });
  const advance = ((later.hue - first.hue) + 360) % 360;
  expect(advance, 'the hue kept cycling').toBeGreaterThan(0);
  expect(advance, 'and was not reset').toBeLessThan(180);
});

test('Q8b. a custom theme with particle fields: its values over Midnight\'s', async ({ page }) => {
  await openReal(page, {}, { fixture: 'v2-themes' });
  // the fixture's active theme is "With v2 fields": particles { h: 20, s: 0.9, l: 0.3, opacity: 0.25 }
  await expect.poll(async () => (await particlesState(page)).material?.opacity).toBe(0.25);
  expect(await particlesState(page)).toMatchObject({ colors: { h: 20, s: 0.9, l: 0.3, opacity: 0.25 } });
});

// ----- Q9 -----

test('Q9. classic and another tab: classic\'s Amount moves the field until the new app writes its own', async ({ page, context }) => {
  await seedApp(page, 'v1-classic-shared-files');
  await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await pick(page, 'points').toBe(5000);

  const classic = await context.newPage();
  await noWebGL(classic);
  await gotoClassic(classic);
  await classic.locator('#settingsBtn').click();
  await expect(classic.locator('#settingsModal')).toBeVisible();
  await classic.fill('#particleCount', '6000');
  await classic.locator('#particleCount').dispatchEvent('change');
  await expect.poll(async () => (await readLocal(classic, ['hw.particlesCount']))['hw.particlesCount']).toBe('6000');
  await pick(page, 'points').toBe(6000);
  expect(await storedSettings(page), 'following classic writes nothing').toBeNull();

  const other = await context.newPage();
  await noWebGL(other);
  await other.goto(REAL_URL);
  expect(await waitBooted(other)).toBe('ready');
  const result = await other.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    return (await (await boot).particles.change({ count: 1500 })).status;
  });
  expect(result).toBe('saved');
  await pick(page, 'points').toBe(1500);
  expect(await storedSettings(page)).toBe('{"particles":{"on":true,"count":1500,"max":10000}}');

  await classic.fill('#particleCount', '7000');
  await classic.locator('#particleCount').dispatchEvent('change');
  await expect.poll(async () => (await readLocal(classic, ['hw.particlesCount']))['hw.particlesCount']).toBe('7000');
  const f = (await particlesState(page)).frames;
  await expect.poll(async () => (await particlesState(page)).frames, 'time for the event to arrive').toBeGreaterThan(f + 30);
  expect(await particlesState(page)).toMatchObject({ count: 1500, points: 1500 });
  expect((await writesOf(page)).classic, 'the new app never writes classic\'s keys').toEqual([]);
});

test('Q9b. a page that is shown again re-reads what it missed (no storage event reaches a cached page): pageshow persisted and visibilitychange', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  expect(await particlesState(page)).toMatchObject({ count: 5000, source: 'stored' });
  // A write made by this page itself fires no `storage` event here, which is what a page in the back/forward cache is spared too.
  await page.evaluate(() => localStorage.setItem('hw.particlesCount', '7000'));
  await page.waitForTimeout(300); // a negative check: nothing follows by itself
  expect((await particlesState(page)).count).toBe(5000);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await pick(page, 'count').toBe(7000);
  await pick(page, 'points').toBe(7000);
  expect(await particlesState(page)).toMatchObject({ count: 7000, source: 'stored' });

  await page.evaluate(() => localStorage.setItem('hw.particlesCount', '8000'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // the page is visible
  await pick(page, 'count').toBe(8000);

  // and the theme: the stored active theme is applied to the page and to the field's colours
  expect((await particlesState(page)).colors).toEqual(MIDNIGHT);
  await page.evaluate(() => localStorage.setItem('hw.mp_active_theme_v1', 'arctic-frost'));
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await expect.poll(async () => (await particlesState(page)).colors).toEqual({ h: 200, s: 0.6, l: 0.7, opacity: 0.5 });

  // a pageshow that is not from the cache (persisted false) looks at nothing; nothing here wrote a stored value of the new app or of classic's keys
  await page.evaluate(() => localStorage.setItem('hw.particlesCount', '9000'));
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })));
  await page.waitForTimeout(300);
  expect((await particlesState(page)).count).toBe(8000);
  expect((await writesOf(page)).settings).toEqual([]);
});

// ----- Q10 -----

test('Q10a. a read-only store: the page shows the change, the toast says it was not saved, nothing is written', async ({ page }) => {
  await openReal(page, { 'hw.schema': '3' });
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  await particleControls(dialog).toggle.uncheck();
  await expect(page.locator('#particles')).toBeHidden();
  const words = await page.evaluate(async () => (await import('/src/fx/control.js')).PARTICLES_NOT_SAVED);
  await expect(page.locator('.toast .toast-text')).toHaveText(words); // Changes on purpose in v1.9.0: Report this
  expect(await particlesState(page)).toMatchObject({ on: false, source: 'page', points: 0 });
  expect(await storedSettings(page)).toBeNull();
  expect((await writesOf(page)).settings).toEqual([]);

  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  await pick(page, 'points').toBe(5000);
  expect(await particlesState(page)).toMatchObject({ on: true, source: 'stored' });
});

test('Q10b. an unreadable mp.settings: the seed is shown, a change shows the toast and the key stays as it was', async ({ page }) => {
  await openReal(page, { 'mp.settings': '{', 'hw.particlesCount': '3000' });
  await pick(page, 'points').toBe(3000);
  expect(await particlesState(page)).toMatchObject({ on: true, count: 3000, max: 10000, source: 'stored' });
  const dialog = await openAppearance(page);
  await particleControls(dialog).reset.click();
  const words = await page.evaluate(async () => (await import('/src/fx/control.js')).PARTICLES_NOT_SAVED);
  await expect(page.locator('.toast .toast-text')).toHaveText(words); // Changes on purpose in v1.9.0: Report this
  expect(await particlesState(page)).toMatchObject({ count: 5000, source: 'page' });
  expect(await storedSettings(page)).toBe('{');
  expect((await writesOf(page)).settings).toEqual([]);
});

// ----- Q16 -----

test('Q16. Amount at 10,000: 10,000 points, running, the frames go on and the console stays empty', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  // Everything said in the console from the change on, warnings and logs too (guard() fails on errors only). The load's own notes of the browser (the
  // Permissions-Policy feature it doesn't know, Playwright's blocked worker) are before this. Left out: the software GL driver's note about a slow read-back
  // ("GPU stall due to ReadPixels"), which SwiftShader writes by itself in headless Chromium.
  const said = [];
  page.on('console', (message) => {
    if (!/GL Driver Message \(OpenGL, Performance, /.test(message.text())) said.push(`${message.type()}: ${message.text()}`);
  });
  await c.amount.fill('10000');
  await pick(page, 'points').toBe(10000);
  await expect.poll(async () => (await storedParticles(page))?.count).toBe(10000);
  expect(await particlesState(page)).toMatchObject({ available: true, on: true, count: 10000, max: 10000, running: true });
  const frames = (await particlesState(page)).frames;
  await expect.poll(async () => (await particlesState(page)).frames, 'the frames go on at 10,000 points').toBeGreaterThan(frames + 10);
  expect(await particlesState(page)).toMatchObject({ points: 10000, running: true });
  expect(said).toEqual([]);
});

// ----- Q12 -----

test('Q12. no WebGL: no field, no error, the controls disabled with the reason, a theme tile still picks @nowebgl', async ({ page, context }, testInfo) => {
  if (withoutWebGLProject(testInfo)) await noWebGL(context);
  await openReal(page);
  await expectNoWebGLPage(page);
  // The tile's pick is stored (the theme engine's own write); the particle fields are not part of it, and classic's keys are never written.
  await expect.poll(async () => JSON.parse((await storedSettings(page)) ?? '{}').lastLightTheme).toBe('arctic-frost');
  expect(JSON.parse(await storedSettings(page))).not.toHaveProperty('particles');
  expect((await writesOf(page)).classic).toEqual([]);
});

// ----- Q13 -----

test('Q13. a renderer that fails after a context was made: the page is ready, the field unavailable, nothing logged', async ({ page }) => {
  await page.addInitScript(() => {
    for (const ctor of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
      if (ctor) ctor.prototype.getContextAttributes = function () { return null; };
    }
  });
  await openReal(page);
  await expectNoWebGLPage(page, { reason: 'renderer' });
});

// ----- Q14 -----

test('Q14a. the keyboard: Tab order, Enter and Space never close the dialog, Max takes a typed value', async ({ page }) => {
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  const stays = async (step) => expect(dialog, step).toBeVisible();

  await c.toggle.focus();
  await page.keyboard.press('Tab');
  await expect(c.amount).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(c.max).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(c.reset).toBeFocused();

  await c.toggle.focus();
  await page.keyboard.press('Enter');
  await stays('Enter on the switch');
  await expect(c.toggle).toBeChecked(); // Enter does not toggle a checkbox
  await page.keyboard.press('Space');
  await stays('Space on the switch');
  await expect(c.toggle).not.toBeChecked();
  await page.keyboard.press('Space');
  await expect(c.toggle).toBeChecked();

  await c.amount.focus();
  await page.keyboard.press('Enter');
  await stays('Enter on the slider');
  await page.keyboard.press('Space');
  await stays('Space on the slider');

  await c.max.focus();
  await page.keyboard.press('Enter');
  await stays('Enter on Max');
  await page.keyboard.press('Space');
  await stays('Space on Max');
  await c.max.fill('4000');
  await c.max.press('Enter');
  await stays('Enter after typing in Max');
  await expect.poll(async () => (await storedParticles(page))?.max).toBe(4000);
  await expect(c.amount).toHaveAttribute('max', '4000');

  await c.reset.focus();
  await page.keyboard.press('Enter');
  await stays('Enter on Reset');
  await page.keyboard.press('Space');
  await stays('Space on Reset');
  await expect(c.amount).toHaveValue('4000');
});

for (const width of [1440, 390]) {
  test(`Q14b. at ${width} px a 1,000,000 bubble stays inside the panel, which never scrolls sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openReal(page);
    await pick(page, 'points').toBe(5000);
    const dialog = await openAppearance(page);
    const c = particleControls(dialog);
    await c.toggle.uncheck(); // so no million points are drawn
    await expect(page.locator('#particles')).toBeHidden();
    await c.max.fill('1000000');
    await c.max.press('Enter');
    await expect(c.amount).toHaveAttribute('max', '1000000');
    const panel = page.getByRole('tabpanel', { name: 'Appearance', exact: true });

    for (const amount of ['1000000', '0']) {
      await c.amount.fill(amount);
      await expect(dialog.locator('.particle-settings .slv')).toHaveText(Number(amount).toLocaleString('en-US'));
      await dialog.locator('.particle-settings').scrollIntoViewIfNeeded();
      const m = await panel.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(m.scroll, `the panel's scrollWidth at Amount ${amount}`).toBe(m.client);
      const pb = await panel.boundingBox();
      const bb = await dialog.locator('.particle-settings .slv').boundingBox();
      expect(bb.x, `the bubble's left edge at ${amount}`).toBeGreaterThanOrEqual(pb.x);
      expect(bb.x + bb.width, `the bubble's right edge at ${amount}`).toBeLessThanOrEqual(pb.x + pb.width);
    }
  });
}

test('Q14c. forced colors: the switch and the slider are native again', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openReal(page);
  await pick(page, 'points').toBe(5000);
  const dialog = await openAppearance(page);
  const c = particleControls(dialog);
  for (const control of [c.toggle, c.amount]) {
    expect(await control.evaluate((el) => getComputedStyle(el).appearance)).toBe('auto');
  }
});

// ----- Q15 -----

test('Q15. the theme editor\'s particle color and opacity reach the field live and leave with Esc, nothing written', async ({ page }, testInfo) => {
  await openReal(page);
  const first = await particlesState(page);
  if (!first.available) {
    expect(isEngineWithoutGuarantee(testInfo), 'Chromium has software WebGL here: the field must be available').toBe(true);
    untestable(testInfo, NO_WEBGL_ENGINE(testInfo.project.name));
    return;
  }
  await lightField(page); // the frames are cheap: the colors are what is checked
  await pick(page, 'colors').toEqual(MIDNIGHT);
  const dialog = await openAppearance(page);

  await dialog.getByRole('textbox', { name: 'Particle color', exact: true }).fill('#00ff00');
  await pick(page, 'colors').toEqual({ h: 120, s: 1, l: 0.5, opacity: 0.22 });
  await dialog.getByRole('slider', { name: 'Particle opacity', exact: true }).fill('60');
  await pick(page, 'colors').toEqual({ h: 120, s: 1, l: 0.5, opacity: 0.6 });
  expect((await particlesState(page)).material.opacity, 'the live material, not only the value').toBe(0.6);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await pick(page, 'colors').toEqual(MIDNIGHT);
  expect((await particlesState(page)).material.opacity).toBe(MIDNIGHT.opacity);
  expect(await storedSettings(page)).toBeNull();
  const w = await writesOf(page);
  expect(w.settings).toEqual([]);
  expect(w.classic).toEqual([]);
  expect(await readLocal(page, ['hw.mp_custom_themes_v1', 'hw.mp_active_theme_v1'])).toEqual({});
});
