// B5: without WebGL, particles.js called renderer.setSize at top level while renderer was null, so the whole file threw;
// the particle globals were never defined, and the start-up code then read PARTICLE_COLORS. Fixed in v1.1.1: js/globals.js
// creates the renderer only after a WebGL context could be made on a scratch canvas (so three.js never logs its own
// "Error creating WebGL context"), and particles.js does nothing that needs a renderer when there is none.
// (The CDN-offline half of B5 went with v1.1.1's vendoring: classic loads no CDN file any more.)
//
// Runs in the nowebgl project (--disable-3d-apis); the tests that need no WebGL are tagged @nowebgl too and run in every
// project, so the stored data of a load without WebGL is compared with the same expectation as a load with it.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { gotoClassic } from './ready.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { settle } from './bugs1-support.js';

// The probe-succeeds-and-the-renderer-fails test is the one place where three.js logs its own error for a failed context;
// that allowance is for that test alone. Everywhere else classic's console stays clean, three.js's own WebGL log included.
const RENDERER_FAILS = 'B5: when the probe succeeds and the renderer then fails, classic carries on without the background';
guard({
  allow: (testInfo) => (testInfo.title === RENDERER_FAILS
    ? [{
        match: /THREE\.WebGLRenderer: Error creating WebGL context/,
        reason: 'not a bug: the test makes every WebGL context after the probe fail on purpose, and three.js logs its own error before globals.js catches it',
      }]
    : []),
});

test('B5: without WebGL the page loads without a single page error', { tag: '@nowebgl' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'nowebgl', 'only meaningful without WebGL');
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion() } });
  await gotoClassic(page);
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await settle(page, 500); // start-up code is async: let its rejection arrive

  expect(await page.evaluate(() => renderer === null)).toBe(true); // really without WebGL
  expect(await page.evaluate(() => typeof PARTICLE_COLORS)).toBe('object'); // defined whatever happens with WebGL
  expect(errors).toEqual([]);
});

// Data safety: a load without WebGL writes the same keys and values as a load with it. The user is known, with every
// key classic reads, and the expectation is spelled out. It is the same in every project (desktop, tablet, mobile and
// nowebgl), so the two cases cannot drift apart.
const TASK = {
  id: 't_b5task01', title: 'Keep me', due: '2099-01-02', description: 'some *markdown*', color: '#22c55e', iconId: null,
  attachments: [], completed: false, createdAt: 1700000000000,
};
for (const particles of ['1', '0']) {
  test(`B5: a known user's stored keys and values after a load are exactly the expected set (hw.particles ${particles})`, { tag: '@nowebgl' }, async ({ page }) => {
    const version = JSON.stringify(classicVersion());
    const stored = {
      noFirstVisit: 'true',
      lastLoadedVersion: version,
      'hw.tasks': JSON.stringify([TASK]),
      'hw.sort': 'title',
      'hw.autosaveAttachments': '0',
      'hw.particles': particles,
      'hw.particlesCount': '1234',
      'hw.particlesMax': '5000', // v1.1.4: two more settings keys that a load never writes
      'mp.classic': '1',
    };
    await seed(page, { local: stored });
    await gotoClassic(page);
    await expect(page.locator('#todoList .todo-item')).toHaveCount(1); // render() runs after loadLocal
    await expect(page.locator('#particleCount')).toHaveValue('1234');
    await settle(page, 500); // initParticles and the rest of start-up have run

    // Changes on purpose in v1.1.2: the load writes only what is missing, here the seal of hw.tasks (the same string).
    expect(await readLocal(page)).toEqual({
      noFirstVisit: 'true',
      lastLoadedVersion: version,
      'hw.tasks': JSON.stringify([TASK]),
      'hw.tasksSeal': sealOf(JSON.stringify([TASK])),
      'hw.sort': 'title',
      'hw.autosaveAttachments': '0',
      'hw.particles': particles,
      'hw.particlesCount': '1234',
      'hw.particlesMax': '5000',
      'mp.classic': '1',
    });
  });
}

// A first visit has no storage at all: classic writes the version markers and nothing else, and a load without WebGL writes the
// same.
//
// Changes on purpose in v1.1.2: this test used to expect the defaults too (hw.tasks '[]', hw.sort, hw.autosaveAttachments and
// hw.particles); now a key is written only when it changes.
test('B5: a first visit stores exactly the default keys and values', { tag: '@nowebgl' }, async ({ page }) => {
  await gotoClassic(page); // a fresh context: no seed, no storage
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await settle(page, 500); // onPageLoad (on load) and the rest of start-up have run

  expect(await readLocal(page)).toEqual({
    noFirstVisit: 'true',
    lastLoadedVersion: JSON.stringify(classicVersion()),
  });
});

// The probe is the first WebGL getContext call on any canvas; here it gets a stub that satisfies webglAvailable(), and
// every later WebGL call (three.js asking for its renderer's context) gets null, so `new THREE.WebGLRenderer` throws.
// 2D contexts are untouched. globals.js catches that, warns, and leaves renderer null.
//
// Changes on purpose in v1.1.2: the load writes the seal of hw.tasks, so the key set at the end holds hw.tasksSeal.
test(RENDERER_FAILS, { tag: '@nowebgl' }, async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    let webglCalls = 0;
    window.__webglCalls = () => webglCalls;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      if (!/^(experimental-)?webgl2?$/.test(type)) return real.call(this, type, ...rest);
      webglCalls += 1;
      return webglCalls === 1 ? { getExtension: () => null } : null;
    };
  });
  const version = JSON.stringify(classicVersion());
  await seed(page, {
    local: {
      noFirstVisit: 'true',
      lastLoadedVersion: version,
      'hw.tasks': JSON.stringify([TASK]),
      'hw.sort': 'title',
      'hw.autosaveAttachments': '0',
      'hw.particles': '1',
      'hw.particlesCount': '1234',
      'hw.particlesMax': '5000',
      'mp.classic': '1',
    },
  });
  await gotoClassic(page);
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1); // classic carries on: the seeded task renders
  await expect(page.locator('#particleCount')).toHaveValue('1234'); // the particle settings show what is stored
  await expect(page.locator('#particlesToggle')).toBeChecked();
  await settle(page, 500);

  expect(await page.evaluate(() => window.__webglCalls())).toBeGreaterThan(1); // three.js did ask, after the probe
  expect(await page.evaluate(() => renderer === null)).toBe(true); // and the renderer failed
  expect(await page.evaluate(() => typeof particles !== 'undefined' && !!particles)).toBe(false);
  expect(errors).toEqual([]);
  expect(await readLocal(page)).toEqual({
    noFirstVisit: 'true',
    lastLoadedVersion: version,
    'hw.tasks': JSON.stringify([TASK]),
    'hw.tasksSeal': sealOf(JSON.stringify([TASK])),
    'hw.sort': 'title',
    'hw.autosaveAttachments': '0',
    'hw.particles': '1',
    'hw.particlesCount': '1234',
    'hw.particlesMax': '5000',
    'mp.classic': '1',
  });
});

test('B5: without WebGL the particle controls are settings: shown, stored, and there is no background', { tag: '@nowebgl' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'nowebgl', 'only meaningful without WebGL');
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), 'hw.particlesCount': '1234' } });
  await gotoClassic(page);
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await expect(page.locator('#particleCount')).toHaveValue('1234');
  await expect(page.locator('#particlesToggle')).toBeChecked();
  const noBackground = () => page.evaluate(() => ({
    renderer: renderer === null,
    particles: typeof particles !== 'undefined' && !!particles,
    animating: animationId !== null,
    sceneChildren: scene.children.length,
    context: !!(document.getElementById('three-canvas').getContext('webgl2') || document.getElementById('three-canvas').getContext('webgl')),
  }));
  const none = { renderer: true, particles: false, animating: false, sceneChildren: 0, context: false };
  expect(await noBackground()).toEqual(none);

  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  const toggle = page.locator('label.styled-checkbox', { has: page.locator('#particlesToggle') });
  const local = (key) => page.evaluate((k) => localStorage.getItem(k), key);

  await toggle.click(); // off: stored, and the amount field is hidden as it is with WebGL
  await expect(page.locator('#particlesToggle')).not.toBeChecked();
  expect(await local('hw.particles')).toBe('0');
  await expect(page.locator('#particleOpts')).toHaveClass(/\bhidden\b/);
  await toggle.click(); // on again
  await expect(page.locator('#particlesToggle')).toBeChecked();
  expect(await local('hw.particles')).toBe('1');
  await expect(page.locator('#particleOpts')).not.toHaveClass(/\bhidden\b/);

  await page.fill('#particleCount', '200'); // the change listener stores the amount
  await page.locator('#particleCount').dispatchEvent('change');
  expect(await local('hw.particlesCount')).toBe('200');
  expect(await page.evaluate(() => state.particlesCount)).toBe(200);
  await page.locator('#particle-reset').click();
  // Changes on purpose in v1.1.4 (B14): Reset gives 5,000 (it gave 3,500)
  expect(await local('hw.particlesCount')).toBe('5000');
  await expect(page.locator('#particleCount')).toHaveValue('5000');

  await page.mouse.click(300, 300); // a click ripple has nothing to animate
  await page.setViewportSize({ width: 1000, height: 700 }); // resize
  await settle(page, 300);
  expect(await noBackground()).toEqual(none);
});
