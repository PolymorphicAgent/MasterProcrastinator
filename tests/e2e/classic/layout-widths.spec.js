// B26 (v1.1.4): classic fits the screen at every width below 980 px, and its layout from 981 px up is unchanged.
//
// The widths: 390, 360 and 320 px in the mobile project, 768 px in the tablet project, 979 and 981 px in the desktop project
// (`setViewportSize`; each test skips itself elsewhere, with its reason). Everything is measured after the fonts are loaded
// and the title's typing animation has finished (it animates the width). B3 (long words) is part of it: the page is also
// seeded with the long-URL fixtures, and must be no wider than the viewport.
//
// A "real" click here is Playwright's locator.click() (locator.tap() in the mobile project): it waits for the element to be
// visible, stable and the one that receives the pointer, so a header that covers a button fails the test.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { knownUser } from '../../helpers/classic-version.js';
import { fixture } from './bugs1-support.js';
import { waitForLoaded } from './ready.js';

guard();

const THEMES = ['midnight', 'soft-light'];
const ACTION = { timeout: 2000 }; // a click that is refused ("intercepts pointer events") retries until its timeout

const ONLY = {
  mobile: [390, 360, 320],
  tablet: [768],
  desktop: [979, 981],
};

/** Skip outside the project that owns this width. */
function onlyAt(testInfo, width) {
  const widths = ONLY[testInfo.project.name] ?? [];
  test.skip(!widths.includes(width), `${width} px is measured in the ${Object.entries(ONLY).find(([, w]) => w.includes(width))?.[0]} project`);
}

const click = (testInfo, locator) => (testInfo.project.name === 'mobile' ? locator.tap(ACTION) : locator.click(ACTION));

async function boot(page, width, { themeId = 'midnight', local = {} } = {}) {
  await page.setViewportSize({ width, height: 844 });
  await seed(page, { local: { ...knownUser(), 'hw.mp_active_theme_v1': themeId, 'hw.particles': '0', ...local } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await page.evaluate(() => document.fonts.ready);
  // the title types out in 3 s, and its width changes while it does
  await page.waitForFunction(() => {
    const typing = document.querySelector('.typing-title')?.getAnimations().find((a) => a.animationName === 'typing');
    return !!document.querySelector('.typing-title') && (!typing || typing.playState === 'finished');
  });
}

const LONG_WORDS = [['v1-classic-long-urls.json'], ['v1-bug-b03-long-url.json']];

const widthsOf = (page) =>
  page.evaluate(() => ({
    viewport: window.innerWidth,
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));

for (const width of [...ONLY.mobile, ...ONLY.tablet, ...ONLY.desktop]) {
  test(`B26: at ${width} px the page does not scroll sideways`, async ({ page }, testInfo) => {
    onlyAt(testInfo, width);
    await boot(page, width);
    const w = await widthsOf(page);
    expect(w.scroll, 'scrollWidth exceeds the viewport').toBeLessThanOrEqual(width);
    expect(w.scroll, 'scrollWidth exceeds clientWidth').toBeLessThanOrEqual(w.client);
  });

  for (const [name] of LONG_WORDS) {
    test(`B26 and B3: at ${width} px the page does not scroll sideways with ${name} seeded`, async ({ page }, testInfo) => {
      onlyAt(testInfo, width);
      await boot(page, width, { local: fixture(name).local });
      await expect(page.locator('.todo-item').first()).toBeVisible();
      const w = await widthsOf(page);
      expect(w.scroll, 'scrollWidth exceeds the viewport').toBeLessThanOrEqual(width);
      expect(w.scroll, 'scrollWidth exceeds clientWidth').toBeLessThanOrEqual(w.client);
      // and the cards are inside the screen with their buttons
      const out = await page.evaluate(() =>
        [...document.querySelectorAll('.todo-item, .todo-item button')].filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).length);
      expect(out, 'a card or one of its buttons reaches past the screen').toBe(0);
    });
  }
}

test('B26: at 981 px the header is sticky and on one line; at 979 px it is wrapped and static', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'the 979 and 981 px boundary is measured in the desktop project');
  const measure = () =>
    page.evaluate(() => {
      const header = document.querySelector('.app-header');
      const brand = document.querySelector('.brand').getBoundingClientRect();
      const actions = document.querySelector('.header-actions').getBoundingClientRect();
      return { position: getComputedStyle(header).position, brandBottom: brand.bottom, actionsTop: actions.top, brandRight: brand.right, actionsLeft: actions.left };
    });
  await boot(page, 981);
  const wide = await measure();
  expect(wide.position).toBe('sticky');
  expect(wide.actionsLeft, 'the actions sit to the right of the title').toBeGreaterThanOrEqual(wide.brandRight);
  expect(wide.actionsTop, 'the actions start beside the title, not under it').toBeLessThan(wide.brandBottom);
  await boot(page, 979);
  const narrow = await measure();
  expect(narrow.position).toBe('static');
  expect(narrow.actionsTop, 'the actions sit under the title').toBeGreaterThanOrEqual(narrow.brandBottom - 0.5);
});

for (const width of [390, 360, 320, 768]) {
  for (const themeId of THEMES) {
    test(`B26: at ${width} px the title is whole and its cursor sits right after the last letter (${themeId})`, async ({ page }, testInfo) => {
      onlyAt(testInfo, width);
      await boot(page, width, { themeId });
      const title = await page.evaluate(() => {
        const el = document.querySelector('.typing-title');
        const box = el.getBoundingClientRect();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        range.selectNodeContents(walker.nextNode());
        const probe = document.createElement('span');
        probe.style.cssText = 'position:absolute;visibility:hidden;width:1ch;height:1px';
        el.appendChild(probe);
        const ch = probe.getBoundingClientRect().width;
        probe.remove();
        const cursor = parseFloat(getComputedStyle(el).borderRightWidth);
        return {
          cursor, ch,
          textWidth: range.getBoundingClientRect().width,
          contentWidth: box.width - cursor,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          left: box.left,
          right: box.right,
          viewportWidth: document.documentElement.clientWidth,
          logo: document.querySelector('.logo').getBoundingClientRect().width,
        };
      });
      expect(title.cursor, 'the cursor border of the title is not 3px any more: update this check').toBe(3);
      expect(title.textWidth, 'the text of the title is wider than its content width (clipped)').toBeLessThanOrEqual(title.contentWidth + 1);
      expect(title.contentWidth - title.textWidth, 'the title leaves 1ch or more after the last letter').toBeLessThan(title.ch);
      expect(title.scrollWidth, 'the title scrolls').toBeLessThanOrEqual(title.clientWidth);
      expect(title.left).toBeGreaterThanOrEqual(0);
      expect(title.right).toBeLessThanOrEqual(title.viewportWidth);
      expect(title.logo, 'the logo is no bigger than the 70 px of the desktop').toBeLessThanOrEqual(70.5);
    });
  }
}

for (const width of [390, 360, 320, 768]) {
  for (const themeId of THEMES) {
    test(`B26: at ${width} px each dialog is inside the screen with no sideways overflow (${themeId})`, async ({ page }, testInfo) => {
      onlyAt(testInfo, width);
      // the particles stay on: with them off the amount field of Settings is hidden, and it is the widest thing in the dialog
      await boot(page, width, { themeId, local: { 'hw.particles': '1' } });
      const check = async (selector, label) => {
        const dialog = page.locator(selector);
        await expect(dialog, `${label} is open`).toBeVisible();
        const m = await dialog.evaluate((el) => {
          const r = el.getBoundingClientRect();
          // anything inside that reaches past the dialog's right edge
          const past = [...el.querySelectorAll('*')].filter((c) => {
            const cr = c.getBoundingClientRect();
            return cr.width > 0 && cr.right > r.right + 0.5 && getComputedStyle(c).position !== 'fixed' && !c.closest('[hidden]');
          }).map((c) => `${c.tagName.toLowerCase()}${c.id ? '#' + c.id : ''}.${String(c.className).split(' ')[0]}`);
          // anything inside a section (the particle settings, the theme editor) that reaches past that section's right edge
          const pastSection = [...el.querySelectorAll('.section *')].filter((c) => {
            const section = c.parentElement.closest('.section');
            const cr = c.getBoundingClientRect();
            return section && cr.width > 0 && cr.right > section.getBoundingClientRect().right + 0.5;
          }).map((c) => `${c.tagName.toLowerCase()}${c.id ? '#' + c.id : ''}.${String(c.className).split(' ')[0]}`);
          return { pastSection: pastSection.slice(0, 5), left: r.left, right: r.right, scroll: el.scrollWidth, client: el.clientWidth, viewport: document.documentElement.clientWidth, past: past.slice(0, 5) };
        });
        expect(m.left, `${label} starts left of the screen`).toBeGreaterThanOrEqual(0);
        expect(m.right, `${label} ends right of the screen`).toBeLessThanOrEqual(m.viewport);
        expect(m.scroll, `${label} overflows sideways (${m.past.join(', ')})`).toBeLessThanOrEqual(m.client);
        expect(m.past, `${label} has content past its right edge`).toEqual([]);
        expect(m.pastSection, `${label} has content past the right edge of its section`).toEqual([]);
      };

      await click(testInfo, page.locator('#newItemBtn'));
      await check('#itemDialog', 'the item dialog');
      await click(testInfo, page.locator('#closeDialogBtn'));
      await expect(page.locator('#itemDialog')).toBeHidden();

      await click(testInfo, page.locator('#settingsBtn'));
      await check('#settingsModal', 'the settings dialog');
      await click(testInfo, page.locator('#settingsInfo'));
      await check('#readmeModal', 'the About dialog');
      await click(testInfo, page.locator('#closeReadmeBtn'));
      await expect(page.locator('#readmeModal')).toBeHidden();
    });
  }
}

test('B26: real clicks (taps in the mobile project) reach New Task, 🌗, Settings, Export, Import and each dialog\'s close button', async ({ page }, testInfo) => {
  const width = { mobile: 390, tablet: 768, desktop: 979 }[testInfo.project.name];
  test.skip(!width, 'the narrow layout is measured in desktop (979 px), tablet and mobile');
  await boot(page, width);

  await click(testInfo, page.locator('#newItemBtn'));
  await expect(page.locator('#itemDialog')).toBeVisible();
  await click(testInfo, page.locator('#closeDialogBtn'));
  await expect(page.locator('#itemDialog')).toBeHidden();

  await click(testInfo, page.locator('#settingsBtn'));
  await expect(page.locator('#settingsModal')).toBeVisible();
  await click(testInfo, page.locator('#closeSettingsBtn'));
  await expect(page.locator('#settingsModal')).toBeHidden();

  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), click(testInfo, page.locator('#exportBtn'))]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);

  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), click(testInfo, page.locator('#importBtn'))]);
  expect(chooser).toBeTruthy();

  // 🌗: Midnight to Soft Light (B25), by a real click
  await click(testInfo, page.locator('#themeToggle'));
  await expect.poll(() => page.evaluate(() => state.themeSystem.activeThemeId)).toBe('soft-light');
});
