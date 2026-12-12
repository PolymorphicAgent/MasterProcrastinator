// An SVG icon that doesn't load (not XML, or not an SVG): the rasterizer's off-screen Image fires `error`, the rasterizer revokes the object
// URL that it owns, and the icon shows img/placeholder.png (v1.1.3, item 10).
//
// Own spec file because it turns Playwright's tracing off, and allows nothing. The config records a trace of every test
// (`trace: 'retain-on-failure'`), and the trace recorder is what reports a `connect-src` violation for the blob: URL of an image that fails
// to load as an SVG ("Connecting to 'blob:...' violates ... connect-src 'self'"). Without the recorder no browser reports anything: Chromium and
// Firefox, run without tracing, raised no violation and no console error (the review found none in WebKit either; this spec can't run in the
// WebKit of a Windows machine, which can't store the Blob that it seeds). So the guard has no allowance here, and
// this spec also proves that nothing fetches the rasterizer's URL (classic never fetches a blob URL). The CSP stays as it is.
// The rasterizer keeps blob: (a data: URL would also rasterize an SVG with a foreignObject).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { KNOWN, task, waitForApp } from './files-support.js';
import { createdURLs, getCounts, liveURLs, shownURLs, watchFiles } from './files-view-support.js';

test.use({ trace: 'off' });
guard();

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
