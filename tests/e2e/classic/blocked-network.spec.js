// Classic with every request to another origin blocked (v1.1.1, roadmap §7): it needs nothing from the network. A route on the
// whole context aborts any request whose origin is not the page's own; classic must load fully anyway (a first visit, so the
// About dialog opens by itself and fetches ABOUT.md): three.js and marked are there (vendored), About renders its Markdown,
// the particle canvas draws where the engine has WebGL (and there is no renderer where it has not: B5), and the fonts load
// from vendor/. Two things make a foreign request a failure: the route records every request it aborts (the list must stay
// empty), and the guard fails the test on a request to another origin whether or not it is aborted.

import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { guard } from '../../helpers/guard.js';
import { classicPathIn } from '../../helpers/paths.js';
import { characterize } from '../../helpers/characterize.js';
import { escapeRegExp } from './files-support.js';

guard();

characterize((base, dir) => {
  const ABOUT_MD = fs.readFileSync(classicPathIn(dir, 'ABOUT.md'), 'utf8');
  const ABOUT_H1 = /^# (.+)$/m.exec(ABOUT_MD)[1].trim();

  test('with every request to another origin blocked, classic loads fully, fonts and particles included', { tag: ['@smoke', '@nowebgl'] }, async ({ page, context, baseURL }, testInfo) => {
    const own = new URL(baseURL).origin;
    const aborted = [];
    await context.route(
      (url) => url.origin !== own,
      (route) => {
        aborted.push(route.request().url());
        return route.abort('blockedbyclient');
      },
    );
    const seen = [];
    const fontRequests = [];
    page.on('request', (r) => {
      seen.push(r.url());
      if (/\.woff2(\?|$)/.test(r.url())) fontRequests.push(r.url());
    });

    await page.goto(base); // a first visit: no storage

    // The libraries, from vendor/.
    expect(await page.evaluate(() => ({ three: THREE.REVISION, marked: typeof marked.parse }))).toEqual({ three: '149', marked: 'function' });

    // The start-up code ran: the first visit opened About, which fetched ABOUT.md and rendered it with marked.
    await expect(page.locator('#readmeModal')).toHaveJSProperty('open', true);
    await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
    expect(await page.locator('#readmeContent h2').count()).toBeGreaterThan(0);
    expect(await page.locator('#readmeContent li').count()).toBeGreaterThan(0);
    expect(await page.locator('#readmeContent strong').count()).toBeGreaterThan(0); // the **bold** of ABOUT.md is markup
    await expect(page.locator('#newItemBtn')).toBeAttached();

    // The particle canvas: drawn where there is WebGL, no renderer and no context without it. Whether this engine has WebGL
    // is asked here on a scratch canvas of our own (the same three context names as classic's probe), not by looking at classic's
    // renderer, so that a renderer that is missing although WebGL works fails the test in every engine.
    const noWebgl = testInfo.project.name === 'nowebgl';
    const canvas = await page.evaluate(() => {
      const scratch = document.createElement('canvas');
      const probe = ['webgl2', 'webgl', 'experimental-webgl'].some((type) => {
        try { return !!scratch.getContext(type); } catch { return false; }
      });
      const out = { webglProbe: probe, hasRenderer: renderer !== null, drawnPixels: 0 };
      if (renderer) {
        renderer.render(scene, camera); // and read the canvas in the same task, before the browser clears the drawing buffer
        const c = document.getElementById('three-canvas');
        const copy = document.createElement('canvas');
        copy.width = c.width;
        copy.height = c.height;
        const ctx = copy.getContext('2d');
        ctx.drawImage(c, 0, 0);
        const data = ctx.getImageData(0, 0, copy.width, copy.height).data;
        for (let i = 3; i < data.length; i += 4) if (data[i] > 0) out.drawnPixels++;
      }
      return out;
    });
    if (noWebgl) {
      expect(canvas).toEqual({ webglProbe: false, hasRenderer: false, drawnPixels: 0 });
    } else if (canvas.webglProbe) {
      expect(canvas.hasRenderer, 'this engine can make a WebGL context, so classic must have a renderer').toBe(true);
      expect(canvas.drawnPixels).toBeGreaterThan(100);
    } else {
      // Headless Firefox or WebKit that cannot make a WebGL context is a normal load (B5): no renderer, nothing drawn.
      expect(['firefox', 'webkit']).toContain(testInfo.project.name);
      expect(canvas).toEqual({ webglProbe: false, hasRenderer: false, drawnPixels: 0 });
      testInfo.annotations.push({ type: 'untestable', description: `${testInfo.project.name}: no WebGL here, so the particle drawing was not checked` });
    }

    // The fonts, as in the smoke test: Share Tech Mono (the title) and Inter 400 loaded from the vendored files.
    const fonts = await page.evaluate(async () => {
      await document.fonts.load('400 16px Inter'); // the body stack starts with system-ui, so nothing asks for Inter until the page does
      await document.fonts.ready;
      const loaded = (family) => [...document.fonts].filter((f) => f.family.replace(/["']/g, '') === family && f.status === 'loaded').map((f) => f.weight);
      return {
        checks: [document.fonts.check('16px "Share Tech Mono"'), document.fonts.check('400 16px Inter')],
        shareTechMono: loaded('Share Tech Mono').length,
        inter: loaded('Inter'),
      };
    });
    expect(fonts.checks).toEqual([true, true]);
    expect(fonts.shareTechMono).toBeGreaterThan(0);
    expect(fonts.inter).toContain('400');
    for (const url of fontRequests) expect(new URL(url).pathname).toMatch(new RegExp(`^${escapeRegExp(base)}vendor/@fontsource/`));

    // Nothing went to another origin: the route aborted nothing, and every http(s) request was the page's own.
    expect(aborted).toEqual([]);
    expect(seen.filter((u) => /^https?:/.test(u) && new URL(u).origin !== own)).toEqual([]);
  });
});
