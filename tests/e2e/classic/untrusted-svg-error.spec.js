// An SVG icon that doesn't load (not XML, or not an SVG): the rasterizer's off-screen Image fires `error`, the rasterizer revokes the object
// URL that it owns, and the icon shows img/placeholder.png (v1.1.3, item 10).
//
// Own spec file because of its one allowance: Chromium reports a `connect-src` violation for the blob: URL of an image that fails to load as
// an SVG ("Connecting to 'blob:...' violates ... connect-src 'self'"). It comes from the engine's handling of the failed image, and classic
// itself makes no request (it never fetches a blob URL); an SVG that loads reports nothing. The CSP stays as it is.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { KNOWN, task, waitForApp } from './files-support.js';
import { createdURLs, getCounts, liveURLs, shownURLs, watchFiles } from './files-view-support.js';

guard({
  allow: [{
    match: /Connecting to 'blob:.*connect-src|connect-src blocked blob/,
    kind: ['console.error', 'csp violation'],
    reason: "an SVG image that fails to load: Chromium's own report of it as a connect-src violation on its blob: URL (engine, not a request of classic)",
  }],
});

for (const [label, text] of [['text that is not XML', 'hello, not xml'], ['XML that is not an SVG', '<a/>'], ['an SVG cut short', '<svg xmlns="http://www.w3.org/2000/svg" width="16"']]) {
  test(`an SVG icon that does not load (${label}) gets the placeholder, and the rasterizer revokes its URL on error`, async ({ page }) => {
    await seed(page, { local: { ...KNOWN, 'hw.tasks': [task('t_svgbad', 'Broken SVG', { iconId: 'f_svgbad' })] }, files: [{ id: 'f_svgbad', name: 'bad.svg', type: 'image/svg+xml', text }] });
    await watchFiles(page);
    await page.goto(CLASSIC_URL);
    await waitForApp(page);
    await expect(page.locator('.todo-item .icon')).toHaveAttribute('src', 'img/placeholder.png');
    await expect.poll(async () => (await getCounts(page)).delivered).toBeGreaterThanOrEqual(2);
    await page.evaluate(async () => { let chain; do { chain = decodeChain; await chain; } while (chain !== decodeChain); });
    expect((await createdURLs(page)).map((c) => c.type)).toEqual(['image/svg+xml']);
    expect(await liveURLs(page)).toEqual([]); // revoked on the image's error
    expect(await shownURLs(page)).toEqual([]);
  });
}
