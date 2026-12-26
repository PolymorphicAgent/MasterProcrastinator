// The About dialog in classic: what a first-time visitor sees (noFirstVisit absent), what is stored, and the other ways
// it opens. The upgrade notes (lastLoadedVersion older than VERSION, which fetches /version-readmes/..., B17) and the
// pre-2026 user without lastLoadedVersion (B4) belong to the bugs parts and are not touched here.
//
// Project choice:
//  - desktop, tablet, mobile: everything.
//  - @forcedark and @nowebgl: the first-visit test. It is the first thing every new user meets, in any browser setup, and
//    it must work with Force Dark on and with WebGL off. The About fetch and dialog don't depend on WebGL. The other tests
//    add nothing for those projects.
//
// Settings -> About opens over Settings, which stays open under it (v1.1.4, B11: the button has type="button"); it used to submit the
// settings form and close Settings.

import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { guard } from '../../helpers/guard.js';
import { seed, readLocal } from '../../helpers/seed.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { classicPathIn } from '../../helpers/paths.js';
import { notesPath } from './version-notes-support.js';
import { characterize } from '../../helpers/characterize.js';
import { waitForLoaded } from './ready.js';

guard({
  allow: (info) => [
    ...(info.title.startsWith('when ABOUT.md cannot be loaded') || info.title.startsWith('when the version notes cannot be loaded')
      ? [{ match: 'status of 404', reason: 'the test makes ABOUT.md or the version notes answer 404 on purpose; the browser logs the failed load' }]
      : []),
  ],
});

/** Seed `local`, then open classic at `base` (a characterized test's base: no default, so a forgotten one fails at once). */
async function boot(page, base, local) {
  await seed(page, { local });
  await page.goto(base);
}

characterize((base, dir) => {
  // Changes on purpose in v1.1.6: the literal 1.0 follows VERSION (classicVersion()), so a release needs no edit here.
  const CURRENT_VERSION = classicVersion(dir);
  const RETURNING_USER = { noFirstVisit: 'true', lastLoadedVersion: CURRENT_VERSION };

  // The file the dialog renders is classic's own ABOUT.md, so its heading comes from disk rather than from a copy here.
  const ABOUT_MD = fs.readFileSync(classicPathIn(dir, 'ABOUT.md'), 'utf8');
  const ABOUT_H1 = /^# (.+)$/m.exec(ABOUT_MD)[1].trim();

  const dialog = (page) => page.locator('#readmeModal');

  test('first visit (noFirstVisit absent) opens the About dialog, renders ABOUT.md and marks the visit', { tag: ['@forcedark', '@nowebgl'] }, async ({ page }) => {
    const requests = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await boot(page, base, {});

    await expect(dialog(page)).toBeVisible();
    expect(await dialog(page).evaluate((d) => d.open)).toBe(true);
    await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
    await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
    expect(await page.locator('#readmeContent h2').count()).toBeGreaterThan(0);
    expect(await page.locator('#readmeContent li').count()).toBeGreaterThan(0);
    await expect(page.locator('#readmeContent')).not.toHaveText('Loading...');

    // it was ABOUT.md that was fetched, from classic's own folder (base), and nothing from its version-readmes/
    expect(requests.filter((p) => p === `${base}ABOUT.md`)).toHaveLength(1);
    expect(requests.some((p) => p.startsWith(`${base}version-readmes/`))).toBe(false);

    // the visit is recorded as the string 'true' (assigned through localStorage.noFirstVisit = true) and the version
    const local = await readLocal(page);
    expect(local.noFirstVisit).toBe('true');
    expect(JSON.parse(local.lastLoadedVersion)).toEqual(CURRENT_VERSION);
    expect(local.lastLoadedVersion).toBe(JSON.stringify(CURRENT_VERSION));
  });

  test('the visit is recorded as soon as About is requested, before ABOUT.md has loaded', async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    await page.route('**/ABOUT.md', async (route) => {
      await gate;
      await route.continue();
    });
    await boot(page, base, {});
    await page.waitForFunction(() => localStorage.getItem('noFirstVisit') === 'true');
    expect(await dialog(page).evaluate((d) => d.open)).toBe(false); // nothing shown yet
    expect(await page.locator('#readmeContent').textContent()).toBe('Loading...');
    release();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
  });

  test('the dialog closes with its X, and a reload does not show it again', async ({ page }) => {
    await boot(page, base, {});
    await expect(dialog(page)).toBeVisible();
    await page.locator('#closeReadmeBtn').click();
    await expect(dialog(page)).toBeHidden();
    await page.reload();
    await waitForLoaded(page);
    await page.waitForTimeout(300); // About, if it were going to open, does so after one fetch
    expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
  });

  test('Escape closes the dialog', async ({ page }) => {
    await boot(page, base, {});
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
  });

  test('a returning user on the current version gets no dialog and no fetch of ABOUT.md', async ({ page }) => {
    const requests = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await boot(page, base, RETURNING_USER);
    await waitForLoaded(page);
    await page.waitForTimeout(300);
    expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
    expect(requests.filter((p) => p === `${base}ABOUT.md` || p.startsWith(`${base}version-readmes/`))).toEqual([]);
    const local = await readLocal(page);
    expect(local.lastLoadedVersion).toBe(JSON.stringify(CURRENT_VERSION)); // untouched
  });

  test('Settings -> About opens the About dialog with the same content', async ({ page }) => {
    await boot(page, base, RETURNING_USER);
    await waitForLoaded(page);
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#settingsModal')).toBeVisible();
    await page.locator('#settingsInfo').click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
    await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
    // Changes on purpose in v1.1.4 (B11): Settings is still open under About.
    await expect(page.locator('#settingsModal')).toBeVisible();
  });

  // Changes on purpose in v1.1.4 (B17): the notes' path is relative, so the error says `version-readmes/<major>.<minor>.md` and the title is that path.
  // Changes on purpose in v1.1.6: that file name is the one of VERSION (1.1.md after the bump); notesPath() reads it, so no later bump touches the two pins.
  // Changes on purpose in v1.1.3: error messages in the About and notes dialogs are shown as text, not as markup.
  // v1.8.3 (B40): the links had no rule and were the browser's dark blue on a dark theme. The colors are read against a probe that
  // takes the theme's own --text and --link, so the test holds for a dark theme and a light one.
  for (const [theme, stored] of [['Midnight', {}], ['Soft Light', { 'hw.mp_active_theme_v1': 'soft-light' }]]) {
    test(`B40: in ${theme} both links of About are in the text color, underlined in the theme's link color`, async ({ page }) => {
      await boot(page, base, { ...RETURNING_USER, ...stored });
      await waitForLoaded(page);
      await page.locator('#settingsBtn').click();
      await page.locator('#settingsInfo').click();
      await expect(dialog(page)).toBeVisible();
      const links = page.locator('#readmeContent a');
      await expect(links).toHaveText(['open the new version', 'Open an issue on GitHub']);

      const wanted = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('span'));
        const of = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
        const out = { text: of('--text'), link: of('--link') };
        probe.remove();
        return out;
      });
      expect(wanted.text).not.toBe(wanted.link);
      // the theme asked for is the one on the page
      expect(wanted.link).toBe(theme === 'Midnight' ? 'rgb(96, 165, 250)' : 'rgb(37, 99, 235)');
      const look = await links.evaluateAll((all) => all.map((a) => {
        const s = getComputedStyle(a);
        return { color: s.color, line: s.textDecorationLine, lineColor: s.textDecorationColor };
      }));
      const want = { color: wanted.text, line: 'underline', lineColor: wanted.link };
      expect(look).toEqual([want, want]);
    });
  }

  test('when ABOUT.md cannot be loaded the dialog still opens, with a red error and the title Error', async ({ page }) => {
    await page.route('**/ABOUT.md', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'nope' }));
    await boot(page, base, {});
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#readmeDialogTitle')).toHaveText('Error');
    await expect(page.locator('#readmeContent')).toHaveText('Error loading About page: ABOUT.md not found');
    expect(await page.locator('#readmeContent p').evaluate((p) => p.style.color)).toBe('red');
    // the visit was still recorded
    expect((await readLocal(page)).noFirstVisit).toBe('true');
  });

  // Changes on purpose in v1.1.3 (item 11): the error is built with the DOM, so a message that holds markup is text. To get one, the
  // page's marked.parse throws an error whose message is markup (a missing file never has one: the messages are constants).
  const MARKUP_MESSAGE = '<img src=x id="injected-by-message"><b id="injected-b">bold</b>';

  test('an error message with markup in it shows as text in the About dialog', async ({ page }) => {
    await boot(page, base, RETURNING_USER);
    await waitForLoaded(page);
    await page.evaluate((message) => {
      window.__realMarked = window.marked;
      window.marked = { parse: () => { throw new Error(message); } };
    }, MARKUP_MESSAGE);
    await page.locator('#settingsBtn').click();
    await page.locator('#settingsInfo').click();
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#readmeDialogTitle')).toHaveText('Error');
    await expect(page.locator('#readmeContent')).toHaveText('Error loading About page: ' + MARKUP_MESSAGE); // the markup is the text
    expect(await page.locator('#readmeContent *').evaluateAll((els) => els.map((e) => e.localName))).toEqual(['p']); // no element came out of it
    expect(await page.locator('#readmeContent p').evaluate((p) => p.style.color)).toBe('red');
    expect(await page.locator('#readmeDialogTitle').evaluate((t) => t.style.color)).toBe('red');
  });

  test('the title is red after an error and as before after a later successful open, and its display stays flex', async ({ page }) => {
    await boot(page, base, RETURNING_USER);
    await waitForLoaded(page);
    const title = page.locator('#readmeDialogTitle');
    const style = () => title.evaluate((t) => ({ color: t.style.color, display: t.style.display, align: t.style.alignItems }));
    // Changes on purpose in v1.1.4 (B11): About opens over Settings, which stays open when About closes, so Settings is closed too.
    const open = async () => {
      await page.locator('#settingsBtn').click();
      await page.locator('#settingsInfo').click();
      await expect(dialog(page)).toBeVisible();
    };
    const close = async () => {
      await page.locator('#closeReadmeBtn').click();
      await expect(dialog(page)).toBeHidden();
      await page.locator('#closeSettingsBtn').click();
      await expect(page.locator('#settingsModal')).toBeHidden();
    };
    expect(await style()).toEqual({ color: '', display: 'flex', align: 'center' });

    await page.evaluate(() => {
      window.__realMarked = window.marked;
      window.marked = { parse: () => { throw new Error('boom'); } };
    });
    await open();
    await expect(title).toHaveText('Error');
    expect(await style()).toEqual({ color: 'red', display: 'flex', align: 'center' }); // the inline display and align-items are not wiped
    await close();

    await page.evaluate(() => { window.marked = window.__realMarked; });
    await open();
    await expect(title).toHaveText('ℹ️ About');
    await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
    expect(await style()).toEqual({ color: '', display: 'flex', align: 'center' }); // no longer red
  });

  test('when the version notes cannot be loaded the error is the same red text, and a markup message is text too', async ({ page }) => {
    await boot(page, base, RETURNING_USER);
    await waitForLoaded(page);
    await page.route('**/version-readmes/*.md', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'nope' }));
    await page.evaluate(() => showVersionReadme());
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#readmeDialogTitle')).toHaveText('Error');
    await expect(page.locator('#readmeContent')).toHaveText(`Error loading Version README: Version README not found at ${notesPath()}`);
    expect(await page.locator('#readmeContent p').evaluate((p) => p.style.color)).toBe('red');
    expect(await page.locator('#readmeDialogTitle').evaluate((t) => ({ color: t.style.color, display: t.style.display }))).toEqual({ color: 'red', display: 'flex' });
    await page.locator('#closeReadmeBtn').click();

    await page.unroute('**/version-readmes/*.md');
    await page.route('**/version-readmes/*.md', (route) => route.fulfill({ status: 200, contentType: 'text/markdown', body: '# notes' }));
    // a later successful open shows the title as it is, no longer red
    await page.evaluate(() => showVersionReadme());
    await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
    await expect(page.locator('#readmeContent h1')).toHaveText('notes');
    expect(await page.locator('#readmeDialogTitle').evaluate((t) => ({ color: t.style.color, display: t.style.display }))).toEqual({ color: '', display: 'flex' });
    await page.locator('#closeReadmeBtn').click();
    await page.evaluate((message) => { window.marked = { parse: () => { throw new Error(message); } }; }, MARKUP_MESSAGE);
    await page.evaluate(() => showVersionReadme());
    await expect(page.locator('#readmeContent')).toHaveText('Error loading Version README: ' + MARKUP_MESSAGE);
    expect(await page.locator('#readmeContent *').evaluateAll((els) => els.map((e) => e.localName))).toEqual(['p']);
  });
});
