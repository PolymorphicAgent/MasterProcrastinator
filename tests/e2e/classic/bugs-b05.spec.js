// B5: without WebGL, particles.js calls renderer.setSize at top level while renderer is null, so the whole file throws;
// the particle globals are never defined, and the start-up code then reads PARTICLE_COLORS. (The CDN-offline half of
// B5 is not covered here: v1.1.0 may not block or stub the CDN hosts.) Fixed in v1.1.1; a test.fail() until then.
// Runs in the nowebgl project (--disable-3d-apis); the other projects have WebGL, so it skips itself there.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { settle } from './bugs1-support.js';

guard({
  allow: (info) =>
    info.project.name === 'nowebgl'
      ? [
          { match: /setSize/, reason: 'B5: particles.js throws at top level when renderer is null (no WebGL)' },
          { match: /PARTICLE_COLORS is not defined/, reason: 'B5: the particle globals are never defined, then start-up code reads them' },
          {
            match: /THREE\.WebGLRenderer: (A WebGL context could not be created|Error creating WebGL context)/,
            reason: 'B5: three.js logs this itself when WebGL is off (this project turns it off on purpose); classic catches the throw; v1.1.1 probes for WebGL before creating the renderer, so it is never logged, and deletes this allowance',
          },
        ]
      : [],
});

test.fail('B5: without WebGL the page loads without a single page error', { tag: '@nowebgl' }, async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'nowebgl', 'only meaningful without WebGL');
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion() } });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#newItemBtn')).toBeVisible();
  await settle(page, 500); // start-up code is async: let its rejection arrive

  expect(await page.evaluate(() => renderer === null)).toBe(true); // really without WebGL
  expect(errors).toEqual([]);
});
