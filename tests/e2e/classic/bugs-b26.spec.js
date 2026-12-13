// B26 (roadmap §10): classic was not usable at phone width. At 390 px the page was about 880 px wide: the header's title
// block kept its full width (logo and title about 720 px) and the action buttons sat to its right, off the screen, and the
// header intercepted real taps. Fixed in v1.1.4 (responsive header, title, panels, cards and dialogs), together with B25.
//
// Mobile project only: this is the first tap test of the 390 px layout (layout-widths.spec.js measures the other widths).
// Real taps (never dispatchEvent) reach every header button and the dialogs' close buttons; the mobile click helper
// that used to work around B26 is gone.
//
// It checks that the page fits the screen, that the title is whole (the text fits in the title's content width with less
// than 1ch to spare, the title doesn't scroll, and its box is inside the viewport), and then that real taps reach the
// header buttons and the dialogs' close buttons.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { gotoClassic } from './ready.js';
import { knownUser } from '../../helpers/classic-version.js';

guard();

const RETURNING_USER = knownUser();

// A tap that is refused ("intercepts pointer events") retries until its timeout; two seconds is enough for a real tap.
const TAP = { timeout: 2000 };

test('B26: at 390 px classic fits the screen, and real taps reach the header buttons and the dialogs\' close buttons', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', 'B26 is about the 390 px layout: only the mobile project has it');
  await seed(page, { local: { ...RETURNING_USER, 'hw.tasks': [] } });
  await gotoClassic(page);
  await expect(page.locator('#newItemBtn')).toBeAttached();

  // The title types out in 3 s and its width changes while it does: measure after the animation has finished.
  await page.waitForFunction(() => {
    const typing = document.querySelector('.typing-title')?.getAnimations().find((a) => a.animationName === 'typing');
    return !!document.querySelector('.typing-title') && (!typing || typing.playState === 'finished');
  });

  // The page fits the screen: no horizontal overflow.
  const width = page.viewportSize().width;
  expect(width).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), 'the page has horizontal overflow').toBe(width);

  // The title is whole and its cursor sits right after the last letter. The typing animation animates the width, so this
  // needs its end (above) and the loaded font (the width of Share Tech Mono differs from the fallback's).
  await page.evaluate(() => document.fonts.ready);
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
      cursor,
      ch,
      textWidth: range.getBoundingClientRect().width,
      contentWidth: box.width - cursor,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      left: box.left,
      right: box.right,
      viewportWidth: document.documentElement.clientWidth,
    };
  });
  expect(title.cursor, 'the cursor border of the title is not 3px any more: update this check').toBe(3);
  expect(title.textWidth, 'the text of the title is wider than its content width (clipped)').toBeLessThanOrEqual(title.contentWidth + 1);
  expect(title.contentWidth - title.textWidth, 'the title leaves 1ch or more after the last letter (the cursor is not right after it)').toBeLessThan(title.ch);
  expect(title.scrollWidth, 'the title scrolls: its scrollWidth exceeds its clientWidth').toBeLessThanOrEqual(title.clientWidth);
  expect(title.left, 'the box of the title starts left of the viewport').toBeGreaterThanOrEqual(0);
  expect(title.right, 'the box of the title ends right of the viewport').toBeLessThanOrEqual(title.viewportWidth);

  // New Task opens the dialog, and its close button closes it.
  await page.locator('#newItemBtn').tap(TAP);
  await expect(page.locator('#itemDialog')).toBeVisible();
  await page.locator('#closeDialogBtn').tap(TAP);
  await expect(page.locator('#itemDialog')).toBeHidden();

  // Settings opens its dialog, and #closeSettingsBtn closes it.
  await page.locator('#settingsBtn').tap(TAP);
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#closeSettingsBtn').tap(TAP);
  await expect(page.locator('#settingsModal')).toBeHidden();

  // Export starts a download.
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.locator('#exportBtn').tap(TAP)]);
  expect(download.suggestedFilename()).toMatch(/\.json$/);

  // Import opens the file chooser.
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.locator('#importBtn').tap(TAP)]);
  expect(chooser).toBeTruthy();

  // A tap on 🌗 reaches the button.
  await page.evaluate(() => {
    window.__themeToggleClicks = 0;
    document.getElementById('themeToggle').addEventListener('click', () => { window.__themeToggleClicks++; });
  });
  await page.locator('#themeToggle').tap(TAP);
  expect(await page.evaluate(() => window.__themeToggleClicks)).toBe(1);
});
