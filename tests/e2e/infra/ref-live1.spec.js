// The live1.0 reference copy (/__dev/ref/live1.0/): classic 1.0, the code the live site serves until CP-1, boots fully
// through the server's CDN-to-vendored rewrite (server/lib/refrewrite.mjs, v1.1.1). Parity checks later in the roadmap
// (v1.1.6, v1.3.x) compare against this copy, so it has to run for real: theme applied, particle canvas, start-up code ran,
// and no request to another origin. A ref document is served without a CSP, so its inline onload handler runs.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';

guard();

// Classic 1.0's own VERSION, as `git show 8a5ced6:js/globals.js` has it ({ major: 1, minor: 0, ver: 1.0 }; JSON writes 1.0
// as 1). A literal on purpose, not knownUser(): that follows the working tree's VERSION, and once v1.1.6 bumps it classic
// 1.0 would see a "newer" lastLoadedVersion and fetch its version notes (B17).
const CLASSIC_1_0_VERSION = { major: 1, minor: 0, ver: 1 };

test('live1.0 boots fully through the rewrite and talks to no other origin', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  const requests = [];
  const logs = [];
  page.on('request', (req) => requests.push({ url: req.url(), type: req.resourceType() }));
  page.on('console', (msg) => logs.push(msg.text()));
  const responses = new Map();
  page.on('response', (res) => responses.set(new URL(res.url()).pathname, res));

  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: CLASSIC_1_0_VERSION } });
  const doc = await page.goto('/__dev/ref/live1.0/');

  // Served as an old commit: no CSP, and the markup still has classic 1.0's inline handler (the rewrite changes nothing else).
  expect(doc.headers()['content-security-policy']).toBeUndefined();
  expect(await page.evaluate(() => document.body.getAttribute('onload'))).toBe('onPageLoad()');
  expect(await page.evaluate(() => [...document.scripts].map((s) => s.getAttribute('src')).slice(0, 2))).toEqual([
    '/vendor/three/0.149.0/build/three.min.js',
    '/vendor/marked/15.0.12/marked.min.js',
  ]);

  // The start-up code ran: loadLocal finished (it ends with saveLocal), and onPageLoad logged its two version lines.
  await page.waitForFunction(() => localStorage.getItem('hw.tasks') !== null);
  await expect.poll(() => logs.filter((l) => l.startsWith('currentVersion: ')), { message: 'onPageLoad ran' }).toEqual([
    `currentVersion: ${JSON.stringify(CLASSIC_1_0_VERSION)}`,
  ]);
  expect(await page.evaluate(() => JSON.stringify(VERSION))).toBe(JSON.stringify(CLASSIC_1_0_VERSION));

  // The libraries arrived from vendor/, in the versions the CDN URLs named.
  expect(await page.evaluate(() => ({ three: THREE.REVISION, marked: typeof marked.parse }))).toEqual({ three: '149', marked: 'function' });

  // The theme is applied: the default preset (Midnight) wrote its variables inline on <html>.
  expect(await page.evaluate(() => ({
    bg: document.documentElement.style.getPropertyValue('--bg'),
    dataTheme: document.documentElement.getAttribute('data-theme'),
  }))).toEqual({ bg: '#0b1220', dataTheme: 'dark' });

  // The particle canvas has a WebGL renderer (the three normal projects have software WebGL).
  await expect(page.locator('#three-canvas')).toBeAttached();
  expect(await page.evaluate(() => ({
    hasRenderer: renderer !== null,
    canvasHasContext: !!(document.getElementById('three-canvas').getContext('webgl2') || document.getElementById('three-canvas').getContext('webgl')),
  }))).toEqual({ hasRenderer: true, canvasHasContext: true });

  // The fonts stylesheet is the vendored one and Share Tech Mono (the title) loaded from it.
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px "Share Tech Mono"'))).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.typing-title')).fontFamily)).toMatch(/Share Tech Mono/);
  for (const p of ['/vendor/three/0.149.0/build/three.min.js', '/vendor/marked/15.0.12/marked.min.js', '/vendor/fonts/2026-12-05/fonts.css']) {
    expect(responses.get(p)?.status(), `${p} was served`).toBe(200);
  }

  // Every request went to the page's own origin (the guard fails on anything else too), and the seeded version means no
  // version-notes fetch (B17) happened.
  const foreign = requests.filter((r) => /^https?:/.test(r.url) && new URL(r.url).origin !== origin).map((r) => r.url);
  expect(foreign).toEqual([]);
  expect(requests.filter((r) => /version-readmes|ABOUT\.md/.test(r.url)).map((r) => r.url)).toEqual([]);
});
