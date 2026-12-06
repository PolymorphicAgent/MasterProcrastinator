// Smoke: classic loads at CLASSIC_URL in every project with a clean console guard.
// Runs in desktop, tablet and mobile, and (through its tags) in forcedark and nowebgl.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';

// Without WebGL, classic hits B5: particles.js calls renderer.setSize at top level and renderer is null, so the whole
// file throws. v1.1.1 fixes it; the bugs1 part owns B5's test.fail(), this spec only declares the error it expects.
guard({
  allow: (info) =>
    info.project.name === 'nowebgl'
      ? [
          { match: /setSize/, reason: 'B5: particles.js throws at top level when renderer is null (no WebGL)' },
          { match: /PARTICLE_COLORS is not defined/, reason: 'B5: the particle globals are never defined, then theme code reads them' },
          {
            match: /THREE\.WebGLRenderer: (A WebGL context could not be created|Error creating WebGL context)/,
            reason: 'B5: three.js logs this itself when WebGL is off (this project turns it off on purpose); classic catches the throw; v1.1.1 probes for WebGL before creating the renderer, so it is never logged, and deletes this allowance',
          },
        ]
      : [],
});

test('classic loads: the title types out and the particle canvas is there', { tag: ['@forcedark', '@nowebgl'] }, async ({ page }, testInfo) => {
  const noWebgl = testInfo.project.name === 'nowebgl';
  await page.goto(CLASSIC_URL);

  await expect(page).toHaveTitle('Master Procrastinator');

  // The typing animation (3 s) has run to the end: the full title is shown, not clipped.
  const title = page.locator('.typing-title');
  await expect(title).toHaveText('Master Procrastinator');
  await page.waitForFunction(() => {
    const el = document.querySelector('.typing-title');
    const typing = el.getAnimations().find((a) => a.animationName === 'typing');
    return !typing || typing.playState === 'finished';
  });
  const fit = await title.evaluate((el) => ({ shown: el.clientWidth, needed: el.scrollWidth }));
  expect(fit.shown).toBeGreaterThan(100);
  expect(fit.shown).toBeGreaterThanOrEqual(fit.needed - 1); // nothing is clipped any more

  // The app itself is up.
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await expect(page.locator('#todoList')).toBeAttached();
  await expect(page.locator('#completedList')).toBeAttached();

  // The particle canvas: always in the markup; it has a WebGL renderer except in nowebgl.
  await expect(page.locator('#three-canvas')).toBeAttached();
  const gl = await page.evaluate(() => ({
    hasRenderer: renderer !== null, // classic's global (js/globals.js)
    canvasHasContext: !!(document.getElementById('three-canvas').getContext('webgl2') || document.getElementById('three-canvas').getContext('webgl')),
    freshCanvasHasWebgl: !!document.createElement('canvas').getContext('webgl'),
  }));
  if (noWebgl) {
    expect(gl).toEqual({ hasRenderer: false, canvasHasContext: false, freshCanvasHasWebgl: false });
  } else {
    expect(gl).toEqual({ hasRenderer: true, canvasHasContext: true, freshCanvasHasWebgl: true });
  }
});

// Nothing else proves that the forcedark project really is dark: a white block on a blank page is painted dark under
// Chromium's Force Dark Mode and white everywhere else. A screenshot pixel is what the browser painted.
test('the forcedark project paints a white block dark, the others paint it white', { tag: '@forcedark' }, async ({ page }, testInfo) => {
  await page.setContent('<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#fff}div{width:200px;height:200px;background:#fff}</style><div></div>');
  const png = await page.screenshot({ clip: { x: 20, y: 20, width: 20, height: 20 } });
  const [r, g, b] = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    return Array.from(ctx.getImageData(10, 10, 1, 1).data).slice(0, 3);
  }, png.toString('base64'));
  const channels = [r, g, b];
  if (testInfo.project.name === 'forcedark') channels.forEach((c) => expect(c).toBeLessThan(60));
  else channels.forEach((c) => expect(c).toBeGreaterThan(240));
});
