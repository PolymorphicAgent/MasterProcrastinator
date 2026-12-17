// Versioned local URLs (v1.1.1, item 3; roadmap §4.4 Prevention): every same-origin request that is a script or a stylesheet
// carries `?v=<major>.<minor>` of classic's VERSION, the vendored libraries and the fonts stylesheet included. Fonts
// and images are not code and carry nothing.

import { expect, test } from '@playwright/test';
import { classicVersion, knownUser } from '../../helpers/classic-version.js';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { characterize } from '../../helpers/characterize.js';

guard();

characterize((base, dir) => {
  test('every script and stylesheet request of classic carries ?v=<major>.<minor>', { tag: '@forcedark' }, async ({ page, baseURL }) => {
    const v = classicVersion(dir);
    const want = `v=${v.major}.${v.minor}`;
    const code = [];
    page.on('request', (req) => {
      if (!['script', 'stylesheet'].includes(req.resourceType())) return;
      const u = new URL(req.url());
      if (u.origin === new URL(baseURL).origin) code.push({ type: req.resourceType(), path: u.pathname, search: u.search });
    });
    await seed(page, { local: knownUser() });
    await page.goto(base);
    await expect(page.locator('#newItemBtn')).toBeVisible();
    await page.waitForLoadState('load');

    // The page's own scripts and stylesheets, vendored ones included, were all requested.
    const paths = code.map((c) => c.path);
    for (const p of [
      `${base}vendor/three/0.149.0/build/three.min.js`,
      `${base}vendor/marked/15.0.12/marked.min.js`,
      `${base}vendor/fonts/2026-12-05/fonts.css`,
      `${base}js/globals.js`,
      `${base}js/app.js`,
      `${base}css/styles.css`,
    ]) {
      expect(paths, `${p} was requested`).toContain(p);
    }
    expect(code.filter((c) => c.type === 'script').length).toBeGreaterThanOrEqual(10);
    expect(code.filter((c) => c.type === 'stylesheet').length).toBeGreaterThanOrEqual(14);

    const missing = code.filter((c) => c.search !== `?${want}`).map((c) => `${c.type} ${c.path}${c.search}`);
    expect(missing, `requests without ?${want}`).toEqual([]);
  });
});
