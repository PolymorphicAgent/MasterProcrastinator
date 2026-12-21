// The particle background in classic, as it behaves today: on/off, the amount field and its stored value, Reset, text in
// the field, how the page animates it (rotation, hue drift, click ripples, mouse), and how it follows the window.
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - not @nowebgl: every test here needs a WebGL renderer (the scene graph, the material, the animation). Without WebGL
//    (since v1.1.1's B5 fix) the particle settings still work and nothing is drawn; bugs-b05.spec.js covers that.
//  - not @forcedark: particles are WebGL pixels, and every assertion reads state (storage, scene graph, globals), which
//    Force Dark does not change.
//
// Left out on purpose: negative and very large amounts, and Max (B14, fixed in v1.1.4: bugs-b14.spec.js and settings-particle-max.spec.js);
// this spec uses amounts a user can sensibly type (100, 250, 5000) and text. The default and Reset were 3500 until v1.1.4 (B14).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed, readLocal } from '../../helpers/seed.js';
import { characterize } from '../../helpers/characterize.js';
import { knownUser } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

guard(); // nothing to allow: with WebGL available classic's console stays clean

const RETURNING_USER = knownUser();

/** Seed, load, and wait until start-up is done (the particles exist, or are known to be off). */
async function boot(page, base, local = {}) {
  await seed(page, { local: { ...RETURNING_USER, ...local } });
  await page.goto(base);
  await waitForLoaded(page);
  const off = local['hw.particles'] === '0';
  if (!off) await page.waitForFunction(() => typeof particles !== 'undefined' && !!particles && animationId !== null);
}

async function openSettings(page) {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
}

const toggleLabel = (page) => page.locator('label.styled-checkbox', { has: page.locator('#particlesToggle') });

/** The scene as the page sees it. */
function readParticles(page) {
  return page.evaluate(() => ({
    hasParticles: typeof particles !== 'undefined' && !!particles,
    points: typeof particles !== 'undefined' && particles ? particles.geometry.attributes.position.count : null,
    sceneChildren: scene.children.length,
    animating: animationId !== null,
    stateOn: state.particles,
    stateCount: state.particlesCount,
    originalPositions: originalPositions.length,
    toggleChecked: document.getElementById('particlesToggle').checked,
    countValue: document.getElementById('particleCount').value,
    optsHidden: document.getElementById('particleOpts').classList.contains('hidden'),
    fieldSpan2: document.getElementById('particleToggleField').classList.contains('span-2'),
    spacerHidden: document.getElementById('particleSpacer').classList.contains('hidden'),
  }));
}

// Changes on purpose in v1.1.4 (B14): the particle default and Reset become 5,000, and the count is an integer from 0 to Max.
characterize((base) => {
  test('with nothing stored: particles on, 5000 of them, the amount is not stored until changed', async ({ page }) => {
    await boot(page, base);
    const p = await readParticles(page);
    expect(p).toMatchObject({
      hasParticles: true,
      points: 5000,
      sceneChildren: 1,
      animating: true,
      stateOn: true,
      stateCount: 5000,
      toggleChecked: true,
      countValue: '5000',
      optsHidden: false,
    });
    expect(p.originalPositions).toBe(5000 * 3);
    const local = await readLocal(page);
    expect(local['hw.particles']).toBeUndefined(); // changes on purpose in v1.1.2: a setting is written when it changes (the load wrote '1')
    expect(local['hw.particlesCount']).toBeUndefined();
    // the canvas is the renderer's own element, moved to the end of <body>, behind the page
    expect(await page.evaluate(() => renderer.domElement === document.getElementById('three-canvas'))).toBe(true);
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('three-canvas')).position)).toBe('fixed');
  });

  test('hw.particles = 0 starts with no particles, the toggle off and the amount field hidden', async ({ page }) => {
    await boot(page, base, { 'hw.particles': '0' });
    const p = await readParticles(page);
    expect(p).toMatchObject({ hasParticles: false, sceneChildren: 0, animating: false, stateOn: false, toggleChecked: false, optsHidden: true });
    // Odd: at start-up only the amount field is hidden. The toggle's own layout classes (span-2 on its field, the spacer's
    // hidden) are only updated by the toggle's change handler, so the layout differs from what toggling off gives.
    expect(p.fieldSpan2).toBe(false);
    expect(p.spacerHidden).toBe(false);
    await openSettings(page);
    await expect(page.locator('#particlesToggle')).not.toBeChecked();
    await expect(page.locator('#particleOpts')).toBeHidden();
    expect((await readLocal(page))['hw.particles']).toBe('0');
  });

  // Changes on purpose in v1.1.4 (B14): the particle default and Reset become 5,000, and the count is an integer from 0 to Max.
  test('toggling off removes the particles, hides the amount field and stores 0; toggling on brings them back', async ({ page }) => {
    await boot(page, base);
    await openSettings(page);

    await toggleLabel(page).click();
    let p = await readParticles(page);
    expect(p).toMatchObject({ hasParticles: false, sceneChildren: 0, animating: false, stateOn: false, toggleChecked: false, optsHidden: true, fieldSpan2: true, spacerHidden: true, originalPositions: 0 });
    expect((await readLocal(page))['hw.particles']).toBe('0');
    await expect(page.locator('#particleOpts')).toBeHidden();
    expect((await readLocal(page))['hw.particlesCount']).toBeUndefined(); // the amount is not touched

    await toggleLabel(page).click();
    await page.waitForFunction(() => animationId !== null);
    p = await readParticles(page);
    expect(p).toMatchObject({ hasParticles: true, points: 5000, sceneChildren: 1, animating: true, stateOn: true, toggleChecked: true, optsHidden: false, fieldSpan2: false, spacerHidden: false });
    expect(p.originalPositions).toBe(5000 * 3);
    expect((await readLocal(page))['hw.particles']).toBe('1');
    await expect(page.locator('#particleOpts')).toBeVisible();
  });

  test('particles switched off stay off after a reload', async ({ page }) => {
    await boot(page, base);
    await openSettings(page);
    await toggleLabel(page).click();
    await page.reload();
    await waitForLoaded(page);
    const p = await readParticles(page);
    expect(p).toMatchObject({ hasParticles: false, sceneChildren: 0, animating: false, toggleChecked: false, optsHidden: true });
  });

  // Changes on purpose in v1.1.4 (B14): the particle default and Reset become 5,000, and the count is an integer from 0 to Max.
  test('typing a new amount makes exactly that many particles, stores it, and keeps it after a reload', async ({ page }) => {
    await boot(page, base);
    await openSettings(page);
    const input = page.locator('#particleCount');
    await input.fill('100');
    await input.blur(); // the change event
    await page.waitForFunction(() => particles.geometry.attributes.position.count === 100);
    let p = await readParticles(page);
    expect(p).toMatchObject({ hasParticles: true, points: 100, sceneChildren: 1, stateCount: 100, countValue: '100' });
    expect((await readLocal(page))['hw.particlesCount']).toBe('100');
    // Odd: regenerateParticles() never resets originalPositions, so init() appends to it: the old 5000 points' home
    // positions stay first, and the elastic pull-back of the new points aims at those. Pinned as it is.
    expect(p.originalPositions).toBe(5000 * 3 + 100 * 3);

    await page.reload();
    await page.waitForFunction(() => typeof particles !== 'undefined' && !!particles);
    p = await readParticles(page);
    expect(p).toMatchObject({ points: 100, stateCount: 100, countValue: '100' });
    expect(p.originalPositions).toBe(100 * 3);
  });

  // Changes on purpose in v1.1.4 (B14): the particle default and Reset become 5,000, and the count is an integer from 0 to Max.
  test('Reset puts the amount back to 5000 in the field, the state, storage and the scene', async ({ page }) => {
    await boot(page, base, { 'hw.particlesCount': '250' });
    expect((await readParticles(page)).points).toBe(250);
    await openSettings(page);
    await page.locator('#particle-reset').click();
    await page.waitForFunction(() => particles.geometry.attributes.position.count === 5000);
    const p = await readParticles(page);
    expect(p).toMatchObject({ points: 5000, stateCount: 5000, countValue: '5000' });
    expect((await readLocal(page))['hw.particlesCount']).toBe('5000');
  });

  test('a stored amount is used at start-up', async ({ page }) => {
    await boot(page, base, { 'hw.particlesCount': '250' });
    const p = await readParticles(page);
    expect(p).toMatchObject({ points: 250, stateCount: 250, countValue: '250' });
  });

  // Changes on purpose in v1.1.4 (B14): the particle default and Reset become 5,000, and the count is an integer from 0 to Max.
  test('a stored amount that is text or empty falls back to 5000 (and is left in storage, never written)', async ({ page }) => {
    for (const bad of ['abc', '']) {
      await boot(page, base, { 'hw.particlesCount': bad });
      const p = await readParticles(page);
      expect(p, `stored ${JSON.stringify(bad)}`).toMatchObject({ points: 5000, stateCount: 5000, countValue: '5000' });
      expect((await readLocal(page))['hw.particlesCount']).toBe(bad);
    }
  });

  // Changes on purpose in v1.1.4 (B14): the particle default and Reset become 5,000, and the count is an integer from 0 to Max.
  test('text in the amount field is ignored: nothing is stored and the particles are not rebuilt', async ({ page }) => {
    await boot(page, base);
    await openSettings(page);
    const before = await page.evaluate(() => {
      window.__geometryBefore = geometry;
      return particles.geometry.attributes.position.count;
    });
    // A number input can't be typed into with text (fill() refuses), so set the value as a script would. The browser's
    // sanitisation turns 'abc' into an empty value, which is no whole number.
    await page.locator('#particleCount').evaluate((el) => {
      el.value = 'abc';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const p = await readParticles(page);
    // Changes on purpose in v1.1.4 (B14): the field shows the current count again (it showed the empty value)
    expect(p).toMatchObject({ points: before, stateCount: 5000, countValue: '5000' });
    expect(await page.evaluate(() => geometry === window.__geometryBefore)).toBe(true);
    expect((await readLocal(page))['hw.particlesCount']).toBeUndefined();
  });

  test('the particles rotate and the hue drifts while the page is open', async ({ page }) => {
    await boot(page, base, { 'hw.particlesCount': '200' });
    const a = await page.evaluate(() => ({ hue, ry: particles.rotation.y, rx: particles.rotation.x }));
    await page.waitForTimeout(500);
    const b = await page.evaluate(() => ({ hue, ry: particles.rotation.y, rx: particles.rotation.x }));
    expect(b.ry).toBeGreaterThan(a.ry);
    expect(b.rx).toBeGreaterThan(a.rx);
    expect(b.hue).not.toBe(a.hue);
    expect(b.hue).toBeGreaterThanOrEqual(0);
    expect(b.hue).toBeLessThan(360);
  });

  test('a click anywhere on the page starts a ripple at the matching scene position, which ends by itself', async ({ page }) => {
    await boot(page, base, { 'hw.particlesCount': '200' });
    expect(await page.evaluate(() => ripples.length)).toBe(0);
    const at = { x: 120, y: 500 }; // Changes on purpose at the switch-over: below the header, where at 390 px /v1/'s "Try the new version" link sits at y 60 (item 21)
    await page.mouse.click(at.x, at.y);
    const r = await page.evaluate(() => ({ ripple: { ...ripples[0] }, w: innerWidth, h: innerHeight, n: ripples.length }));
    expect(r.n).toBe(1);
    expect(r.ripple.maxRadius).toBe(80);
    expect(r.ripple.radius).toBeLessThan(30); // it grows 0.9 per frame
    expect(r.ripple.x).toBeCloseTo((at.x / r.w - 0.5) * 2 * 75, 5);
    expect(r.ripple.y).toBeCloseTo((at.y / r.h - 0.5) * -2 * 75, 5);
    await page.waitForFunction(() => ripples.length === 0, null, { timeout: 20_000 }); // removed once radius passes 80
  });

  test('moving the mouse sets the parallax target (-1 to +1 across the window), which then decays', async ({ page }) => {
    await boot(page, base, { 'hw.particlesCount': '200' });
    const size = page.viewportSize();
    const read = () => page.evaluate(() => ({ x: mouseX, y: mouseY }));
    // Only the ordering of the targets is asserted, not their size: left < right and top < bottom. (Before B26 the layout viewport of the
    // mobile project was wider than the screen, about 880 px against 390, which made the sizes meaningless; it fits the screen now.)
    await page.mouse.move(1, 1);
    const topLeft = await read();
    await page.mouse.move(size.width - 1, size.height - 1);
    const first = await read();
    expect(first.x).toBeGreaterThan(topLeft.x);
    expect(first.y).toBeGreaterThan(topLeft.y);
    await page.waitForTimeout(600);
    const later = await read();
    expect(Math.abs(later.x)).toBeLessThan(Math.abs(first.x)); // mouseX *= 0.98 every frame
    expect(Math.abs(later.y)).toBeLessThan(Math.abs(first.y));
  });

  test('the canvas follows the window size (resize handler)', async ({ page }) => {
    await boot(page, base, { 'hw.particlesCount': '200' });
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width - 40, height: size.height - 60 });
    await page.waitForFunction(() => document.getElementById('three-canvas').width === Math.floor(innerWidth * devicePixelRatio));
    const c = await page.evaluate(() => {
      const el = document.getElementById('three-canvas');
      return { w: el.width, h: el.height, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, aspect: camera.aspect };
    });
    expect(c.w).toBe(Math.floor(c.iw * c.dpr));
    expect(c.h).toBe(Math.floor(c.ih * c.dpr));
    expect(c.aspect).toBeCloseTo(c.iw / c.ih, 6);
  });

  test('a theme picked while the particles are off is not applied to them when they come back', async ({ page }) => {
    // applyThemeToDOM only recolours PARTICLE_COLORS when a material exists. With the particles off since start-up there is
    // none, so the preset's particle settings are dropped and the new material uses the built-in dark entry (opacity 0.22).
    await boot(page, base, { 'hw.particles': '0' });
    await openSettings(page);
    await page.locator('.theme-tile[data-theme-id="cyberpunk"]').click();
    expect(await page.evaluate(() => state.theme)).toBe('dark');
    await toggleLabel(page).click();
    await page.waitForFunction(() => typeof particles !== 'undefined' && !!particles && animationId !== null);
    expect(await page.evaluate(() => material.opacity)).toBe(0.22); // Cyberpunk's own particle opacity is 0.35
  });
});
