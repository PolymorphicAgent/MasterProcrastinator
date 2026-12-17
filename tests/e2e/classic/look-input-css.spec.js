// v1.1.4: small CSS fixes of classic, seen in the browser, in Midnight and Soft Light.
//   O4:  the description textarea has a thin scrollbar in the theme's colours (as .presets-grid has it).
//   B28: a link in a description takes the theme's --link colour (the visited half is a unit test of the stylesheet,
//        tests/unit/classic-css.test.js: an engine reports a visited link as unvisited, and visiting one would load
//        another origin).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { characterize } from '../../helpers/characterize.js';
import { knownUser } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';

guard();

const THEMES = ['midnight', 'soft-light'];

async function boot(page, base, themeId, local = {}) {
  await seed(page, { local: { ...knownUser(), 'hw.mp_active_theme_v1': themeId, ...local } });
  await page.goto(base);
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

characterize((base) => {
  for (const themeId of THEMES) {
    test(`O4: #descInput has a thin scrollbar in --primary and --surface-2 (${themeId})`, async ({ page }) => {
      await boot(page, base, themeId);
      await page.locator('#newItemBtn').click();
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

  for (const themeId of THEMES) {
    test(`B28: a link in a description has the theme's --link colour (${themeId})`, async ({ page }) => {
      const task = { id: 't_link', title: 'Links', due: '', description: 'A bare https://example.com/page and [a labelled one](https://example.org/x).', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, updatedAt: 1757450000000, completedAt: null };
      await boot(page, base, themeId, { 'hw.tasks': [task] });
      await expect(page.locator('.todo-item .desc a')).toHaveCount(2);
      const link = await resolved(page, '--link');
      for (const color of await page.locator('.todo-item .desc a').evaluateAll((els) => els.map((a) => getComputedStyle(a).color))) {
        expect(color).toBe(link);
      }
      // a link colour that is not the browser's default blue (rgb(0, 0, 238)) and that the theme set
      expect(link).not.toBe('rgb(0, 0, 238)');
    });
  }
});
