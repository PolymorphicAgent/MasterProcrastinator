// v1.1.4: small CSS fixes of classic, seen in the browser, in Midnight and Soft Light.
//   O4:  the description textarea has a thin scrollbar in the theme's colours (as .presets-grid has it).
//   B28: a link in a description takes the theme's --link colour (the visited half is a unit test of the stylesheet,
//        tests/unit/classic-css.test.js: an engine reports a visited link as unvisited, and visiting one would load
//        another origin).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { knownUser } from '../../helpers/classic-version.js';
import { press } from './mobile-click.js';
import { waitForLoaded } from './ready.js';

guard();

const THEMES = ['midnight', 'soft-light'];

async function boot(page, themeId, local = {}) {
  await seed(page, { local: { ...knownUser(), 'hw.mp_active_theme_v1': themeId, ...local } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
}

/** What a theme variable resolves to on <html>, as the rgb() string a computed color has. */
const resolved = (page, variable, property = 'color') =>
  page.evaluate(([v, prop]) => {
    const probe = document.createElement('span');
    probe.style[prop] = `var(${v})`;
    document.body.appendChild(probe);
    const value = getComputedStyle(probe)[prop];
    probe.remove();
    return value;
  }, [variable, property]);

for (const themeId of THEMES) {
  test(`O4: #descInput has a thin scrollbar in --primary and --surface-2 (${themeId})`, async ({ page }) => {
    await boot(page, themeId);
    await press(page, '#newItemBtn');
    await expect(page.locator('#itemDialog')).toBeVisible();
    const style = await page.locator('#descInput').evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: cs.scrollbarWidth, color: cs.scrollbarColor };
    });
    expect(style.width).toBe('thin');
    const primary = await resolved(page, '--primary');
    const surface2 = await resolved(page, '--surface-2');
    expect(style.color).toBe(`${primary} ${surface2}`);
    // the two themes differ, so the check can't pass on a fixed colour
    expect(primary).not.toBe(surface2);
  });
}
