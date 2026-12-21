// The version choice and the way to the new version (A12, D26). v1.1.4, item 12 built the two radios; the switch-over (v1.3.9, items 21 to 23)
// patched them in the present tense: "When I open todo.polimorph.dev in this browser:" with "Open the new version" (the default, `mp.classic`
// absent) and "Stay on 1.1" ('1'), and two links, "Try the new version →" in the header and under the choice, that clear the key and go to
// the new app (`../?v2`, `/?v2` from `/v1/`). Opening Settings reads the key and checks "Stay on 1.1" only for exactly '1'; a choice is
// written through the settings write; a load, opening and closing Settings write nothing; a failed write puts the radios back to what is
// stored. The storage listener ignores the key (sync-storage-events pins that), so a second page's choice shows when Settings is opened
// again. Real clicks; a Storage spy of the context counts every write of every page. This file replaces settings-version-choice.spec.js.
//
// C1 to C7 are the switch-over's (brief, Tests): C1 the radios navigate nowhere and "Stay on 1.1" sends the next root visit to /v1/; C2 the
// header link; C3 the choice's own link, and the radio on a page that stays; C4 classic's scripts blocked; C5 a refused clear; C6 another
// page's choice; C7 the header at 390 px. C8 and C9 are fix1's (O9-2, U9-1): the link's contrast in all ten presets, and its hit area and
// clearance from 981 px up. Mutations: `.try-new` back to color var(--link) (C8, Arctic Frost 3.84:1); the header's top padding back to 14px (C9).
// Mutations each must fail on (shown once in a scratch copy, never committed; the progress Log names them): the click handler with
// preventDefault (C4 passes, C2 fails); the handler without the radio update (C3's page that stays); the header link's href `/?v2` (the
// unit rule, classic-paths); the handler writing '1' (C2); no `getItem` of the key in the boot script is the app's, not this file's.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL, REAL_URL, V1_URL } from '../../helpers/urls.js';
import { waitBooted } from '../app/support.js';
import { LOADED, answer, noWebGL, sealedLocal, task, waitForLoaded } from './store-support.js';

// C4 blocks classic's scripts on purpose: the browser logs each aborted request.
guard({
  allow: (testInfo) => (testInfo.title.startsWith('C4')
    ? [{ match: /Failed to load resource: net::ERR_FAILED/, reason: "C4 aborts classic's script requests on purpose" }]
    : []),
});

// The pages this file lands on (the new app, the root) have no WebGL scene to show, and two pages of software WebGL make the file slow.
test.beforeEach(async ({ context }, testInfo) => {
  if (!testInfo.title.includes(' px ')) await noWebGL(context);
});

const FULL = "Couldn't save: browser storage is full. Export your tasks now.";
const KEY = 'mp.classic';
const LEGEND = 'When I open todo.polimorph.dev in this browser:';
const HINT = 'This choice applies to this browser only, and you can change it at any time.';

async function spy(context) {
  const writes = [];
  await context.exposeBinding('__choiceSpy', (_source, op, key) => { writes.push(`${op} ${key}`); });
  await context.addInitScript(() => {
    for (const name of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        try { window.__choiceSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
        return original.apply(this, args);
      };
    }
  });
  return writes;
}

async function boot(page, context, local = {}) {
  const writes = await spy(context);
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal([task('t_vc1', 'Alpha')]), ...local } });
  writes.length = 0; // the seed's own writes
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  return writes;
}

const openSettings = async (page) => {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
};
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const choice = (page) => page.evaluate(() => ({ move: document.getElementById('classicMove').checked, stay: document.getElementById('classicStay').checked }));
/** Make every setItem and removeItem of the page throw as a full storage does (on), or put the page's own back (off). */
const refuse = (page, on) => page.evaluate((refusing) => {
  if (refusing) {
    window.__real = { setItem: Storage.prototype.setItem, removeItem: Storage.prototype.removeItem };
    for (const name of ['setItem', 'removeItem']) Storage.prototype[name] = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
  } else {
    Object.assign(Storage.prototype, window.__real);
  }
}, on);
const MOVE = { move: true, stay: false };
const STAY = { move: false, stay: true };

test('the question, the two answers and the line under them are on the page', async ({ page, context }) => {
  await boot(page, context);
  await openSettings(page);
  const group = page.locator('fieldset.choice-field');
  await expect(group.locator('legend')).toHaveText(LEGEND);
  await expect(group.locator('label')).toHaveText(['Open the new version', 'Stay on 1.1']);
  await expect(group.locator('.hint')).toHaveText(HINT);
  const link = group.locator('a#classicTryNew');
  await expect(link).toHaveText('Try the new version →');
  await expect(link).toHaveAttribute('href', '../?v2');
  expect(await group.locator('input[type="radio"]').evaluateAll((els) => els.map((e) => [e.name, e.id]))).toEqual([['classicChoice', 'classicMove'], ['classicChoice', 'classicStay']]);
  // it sits under "Functional" and looks like classic's other fields: a .field with the theme's variables
  expect(await group.evaluate((f) => f.classList.contains('field') && f.classList.contains('span-2'))).toBe(true);
  expect(await group.evaluate((f) => getComputedStyle(f).borderTopStyle)).toBe('solid');
});

test('with the key absent the default is checked; a load, opening and closing Settings write nothing and the key stays absent', async ({ page, context }) => {
  const writes = await boot(page, context);
  expect(await choice(page)).toEqual(MOVE);
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
  await page.locator('#closeSettingsBtn').click();
  await openSettings(page);
  await page.locator('#closeSettingsBottomBtn').click();
  expect(writes).toEqual([]);
  expect(await stored(page)).toBeNull();
});

test('"Stay on 1.1" writes \'1\' and survives a reload; "Open the new version" removes the key; neither navigates or closes Settings', async ({ page, context }) => {
  const writes = await boot(page, context);
  const navigations = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });
  await openSettings(page);

  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(writes).toEqual(['setItem mp.classic']);
  expect(await stored(page)).toBe('1');
  expect(await choice(page)).toEqual(STAY);
  await expect(page.locator('#settingsModal')).toBeVisible();

  await page.reload();
  await waitForLoaded(page);
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(await stored(page)).toBe('1');

  writes.length = 0;
  await page.locator('label', { hasText: 'Open the new version' }).click();
  expect(writes).toEqual(['removeItem mp.classic']);
  expect(await stored(page)).toBeNull();
  expect(await choice(page)).toEqual(MOVE);
  await expect(page.locator('#settingsModal')).toBeVisible();
  expect(navigations).toHaveLength(1); // only the reload
});

test('a click on the radio that is already checked is no choice: nothing is written', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await page.locator('label', { hasText: 'Open the new version' }).click();
  expect(writes).toEqual([]);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  writes.length = 0;
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(writes).toEqual([]);
});

test('the arrow keys choose too, through the same write', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await page.locator('#classicMove').focus();
  await page.keyboard.press('ArrowDown');
  expect(writes).toEqual(['setItem mp.classic']);
  expect(await choice(page)).toEqual(STAY);
  await page.keyboard.press('ArrowUp');
  expect(writes).toEqual(['setItem mp.classic', 'removeItem mp.classic']);
  expect(await choice(page)).toEqual(MOVE);
});

test('a second page sets \'1\' while Settings is closed: opening Settings in the first page shows "Stay on 1.1" without a reload', async ({ page, context }) => {
  const writes = await boot(page, context);
  await openSettings(page);
  await page.locator('#closeSettingsBtn').click();
  const other = await context.newPage();
  await other.goto(CLASSIC_URL);
  await waitForLoaded(other);
  await other.evaluate(() => localStorage.setItem('mp.classic', '1'));
  expect(await choice(page)).toEqual(MOVE); // closed Settings is not re-read: the storage listener ignores the key
  writes.length = 0;
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(writes).toEqual([]); // reading writes nothing
  await other.evaluate(() => localStorage.removeItem('mp.classic'));
  await page.locator('#closeSettingsBtn').click();
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
});

test('a stored value other than \'1\' shows the default and stays until a choice is made', async ({ page, context }) => {
  const writes = await boot(page, context, { [KEY]: 'true' });
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
  await page.locator('#closeSettingsBtn').click();
  expect(await stored(page)).toBe('true');
  expect(writes).toEqual([]);
  await openSettings(page);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(await stored(page)).toBe('1');
});

test('a stored \'1\' shows "Stay on 1.1" after the load, and a load writes nothing', async ({ page, context }) => {
  const writes = await boot(page, context, { [KEY]: '1' });
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(writes).toEqual([]);
});

test('a refused write puts the radios back to what is stored, and the message shows once', { tag: '@nowebgl' }, async ({ page, context }) => {
  await boot(page, context);
  const dialogs = answer(page, true);
  await openSettings(page);
  await refuse(page, true);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(await choice(page)).toEqual(MOVE);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  await expect(page.locator('#settingsModal')).toBeVisible();

  // and the other way: the stored value is '1' (written before storage filled up), so a refused "Open the new version" shows "Stay on 1.1" again
  await refuse(page, false);
  await page.evaluate(() => localStorage.setItem('mp.classic', '1'));
  await refuse(page, true);
  await page.locator('#closeSettingsBtn').click();
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  await page.locator('label', { hasText: 'Open the new version' }).click();
  expect(await choice(page)).toEqual(STAY);
  expect(dialogs.map((d) => d.message)).toEqual([FULL, FULL]);
});

// LY-3 (v1.1.4 review): the Amount and Max boxes of one card have the same width (a number input's intrinsic width follows its max's digits),
// and the question's legend is the fieldset's first line inside its border, not on it (a wrapped legend at 360 and 320 px straddled the border).
for (const width of [1440, 390, 360, 320]) {
  test(`at ${width} px the Amount and Max inputs are equally wide and the question sits inside the choice's border`, async ({ page, context }, testInfo) => {
    test.skip({ desktop: width !== 1440, mobile: width === 1440, tablet: true }[testInfo.project.name] ?? true, `${width} px is measured in another project`);
    await page.setViewportSize({ width, height: 844 });
    await boot(page, context, { 'hw.particles': '1' });
    await openSettings(page);
    await expect(page.locator('#particleOpts')).toBeVisible();
    const m = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const fs = box(document.querySelector('.choice-field'));
      const legend = box(document.querySelector('.choice-field legend'));
      const dialog = document.getElementById('settingsModal');
      return {
        amount: box(document.getElementById('particleCount')).width,
        max: box(document.getElementById('particleMax')).width,
        legendTopInside: legend.top - fs.top,
        legendRightInside: fs.right - legend.right,
        legendLeftInside: legend.left - fs.left,
        dialogScroll: dialog.scrollWidth - dialog.clientWidth,
      };
    });
    expect(Math.abs(m.amount - m.max), `Amount ${m.amount} and Max ${m.max}`).toBeLessThan(0.5);
    expect(m.legendTopInside, 'the legend starts on the border').toBeGreaterThan(4);
    expect(m.legendLeftInside).toBeGreaterThan(0);
    expect(m.legendRightInside).toBeGreaterThanOrEqual(0);
    expect(m.dialogScroll, 'Settings scrolls sideways').toBeLessThanOrEqual(0);
  });
}

// ---- the switch-over's cases (C1 to C7) ----------------------------------------------------------------------------------------------

const LINK = 'a#tryNewLink';
const isNewApp = (page) => { const u = new URL(page.url()); return u.pathname === REAL_URL && u.searchParams.has('v2'); };
const landedOnNewApp = async (page) => {
  await page.waitForURL((u) => u.pathname === REAL_URL && u.searchParams.has('v2'));
  expect(await waitBooted(page)).toBe('ready');
};

test('C1. with the key absent "Open the new version" is checked and a radio click navigates nowhere; "Stay on 1.1" sends the next root visit to /v1/', async ({ page, context }) => {
  await boot(page, context);
  expect(await choice(page)).toEqual(MOVE);
  const navigations = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });
  await openSettings(page);
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  await page.locator('label', { hasText: 'Open the new version' }).click();
  await page.locator('label', { hasText: 'Stay on 1.1' }).click();
  await page.waitForTimeout(500);
  expect(new URL(page.url()).pathname).toBe(V1_URL);
  expect(navigations).toEqual([]);
  expect(await stored(page)).toBe('1');

  // the choice is what the root's boot script reads: the next visit of the root lands on /v1/
  await page.goto(REAL_URL);
  await waitForLoaded(page);
  expect(new URL(page.url()).pathname).toBe(V1_URL);
  expect(await stored(page)).toBe('1');
});

test('C2. with \'1\' the header link is visible without opening Settings; it lands on / with ?v2, the key is gone, and a reload stays', async ({ page, context }) => {
  const writes = await boot(page, context, { [KEY]: '1' });
  const link = page.locator(LINK);
  await expect(link).toBeVisible();
  await expect(link).toHaveText('Try the new version →');
  await expect(link).toHaveAttribute('href', '../?v2');
  expect(writes).toEqual([]);
  await link.click();
  await landedOnNewApp(page);
  expect(new URL(page.url()).pathname).toBe(REAL_URL);
  expect(await stored(page)).toBeNull();
  expect(writes.filter((w) => w.endsWith(KEY))).toEqual([`removeItem ${KEY}`]);
  await page.reload();
  expect(await waitBooted(page)).toBe('ready');
  expect(isNewApp(page)).toBe(true);
  expect(await stored(page)).toBeNull();
});

test('C3. the link under the choice does the same, and on a page that stays the radio shows "Open the new version", also after going back', async ({ page, context }) => {
  const writes = await boot(page, context, { [KEY]: '1' });
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  const link = page.locator('a#classicTryNew');
  await expect(link).toBeVisible();

  // a first click is answered once with a 204, so the navigation is cancelled and this page stays (as a restore from the back/forward
  // cache would show it): the click handler alone has to have moved the radio, with one write and no change event
  let answered = 0;
  await page.route((u) => u.pathname === REAL_URL && u.searchParams.has('v2'), (route) => {
    if (answered++ === 0) return route.fulfill({ status: 204 });
    return route.continue();
  });
  await link.dispatchEvent('click'); // (a real click waits for the navigation it starts, which the 204 never completes)
  await expect.poll(() => answered).toBe(1);
  expect(new URL(page.url()).pathname).toBe(V1_URL);
  expect(await choice(page)).toEqual(MOVE); // Settings was not closed or reopened: this is the radio the handler left
  expect(await stored(page)).toBeNull();
  expect(writes.filter((w) => w.endsWith(KEY))).toEqual([`removeItem ${KEY}`]);

  // a second click goes through; the way back shows the same whether or not the page is restored from the cache
  await link.dispatchEvent('click'); // (Playwright's own click does not return on a page whose last navigation was cancelled by the 204)
  await landedOnNewApp(page);
  expect(await stored(page)).toBeNull();
  await page.goBack();
  await waitForLoaded(page);
  expect(new URL(page.url()).pathname).toBe(V1_URL);
  if (!(await page.locator('#settingsModal').isVisible())) await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
  expect(await stored(page)).toBeNull();
});

test('C4. with classic\'s scripts blocked the header link still opens the new version, and the choice stays \'1\'', async ({ page, context }) => {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal([task('t_vc1', 'Alpha')]), [KEY]: '1' } });
  await page.route((u) => u.pathname.startsWith(`${V1_URL}js/`), (route) => route.abort());
  await page.goto(CLASSIC_URL);
  const link = page.locator(LINK);
  await expect(link).toBeVisible();
  expect(await page.evaluate(() => typeof writeSetting)).toBe('undefined'); // classic's scripts did not run
  await link.click();
  await landedOnNewApp(page);
  expect(new URL(page.url()).pathname).toBe(REAL_URL);
  expect(await stored(page)).toBe('1'); // no handler ran: the href alone went to the new app, and the choice is as it was
});

test('C5. a refused clear shows the alert, the page still lands on /?v2, and the key stays \'1\'', async ({ page, context }) => {
  await boot(page, context, { [KEY]: '1' });
  const dialogs = answer(page, true);
  await refuse(page, true);
  await page.locator(LINK).click();
  await landedOnNewApp(page);
  expect(dialogs.map((d) => d.message)).toEqual([FULL]);
  expect(await stored(page)).toBe('1');
});

test('C6. another page\'s choice shows when Settings reopens, and the header link is there either way', async ({ page, context }) => {
  const writes = await boot(page, context);
  await expect(page.locator(LINK)).toBeVisible();
  await openSettings(page);
  expect(await choice(page)).toEqual(MOVE);
  await page.locator('#closeSettingsBtn').click();
  const other = await context.newPage();
  await other.goto(CLASSIC_URL);
  await waitForLoaded(other);
  await other.locator('#settingsBtn').click();
  await other.locator('label', { hasText: 'Stay on 1.1' }).click();
  expect(await stored(other)).toBe('1');
  writes.length = 0;
  await openSettings(page);
  expect(await choice(page)).toEqual(STAY);
  expect(writes).toEqual([]);
  await expect(page.locator(LINK)).toBeVisible();
  await expect(page.locator('a#classicTryNew')).toBeVisible();
  await other.close();
});

test('C7. at 390 px the header link has its own line inside the screen and nothing scrolls sideways', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'mobile', '390 px is the mobile project');
  await boot(page, context, { [KEY]: '1' });
  const m = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const link = box(document.getElementById('tryNewLink'));
    const brand = box(document.querySelector('.brand'));
    const actions = box(document.querySelector('.header-actions'));
    const root = document.documentElement;
    return {
      width: window.innerWidth, left: link.left, right: link.right, height: link.height,
      belowBrand: link.top >= brand.bottom - 0.5, aboveActions: link.bottom <= actions.top + 0.5,
      overflow: root.scrollWidth - root.clientWidth, header: document.querySelector('.app-header').scrollWidth - document.querySelector('.app-header').clientWidth,
    };
  });
  expect(m.width).toBe(390);
  expect(m.left, 'the link starts inside the screen').toBeGreaterThanOrEqual(0);
  expect(m.right, 'the link ends inside the screen').toBeLessThanOrEqual(m.width);
  expect(m.height).toBeGreaterThan(0);
  expect(m.belowBrand && m.aboveActions, 'the link is on its own line between the title and the actions').toBe(true);
  expect(m.overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0);
  expect(m.header, 'the header scrolls sideways').toBeLessThanOrEqual(0);
});

// ---- the header link's look (v1.3.9 fix1: O9-2, U9-1) -----------------------------------------------------------------------------------

test('C8. in all ten presets the link text is 4.5:1 or more on the page and on the dialog, and its underline is the theme\'s --link', async ({ page, context }) => {
  await boot(page, context, { [KEY]: '1' });
  await openSettings(page);
  const rows = await page.evaluate(() => {
    const rgb = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = (c) => { const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (a, b) => { const [hi, lo] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
    const out = [];
    for (const theme of PRESET_THEMES) {
      applyThemeToDOM(theme);
      const root = getComputedStyle(document.documentElement);
      for (const [id, behind] of [['tryNewLink', '--bg'], ['classicTryNew', '--surface']]) {
        const cs = getComputedStyle(document.getElementById(id));
        // an opaque color: the variable, resolved through a probe element
        const probe = document.createElement('i');
        probe.style.color = `var(${behind})`;
        document.body.append(probe);
        const behindColor = getComputedStyle(probe).color;
        probe.style.color = 'var(--link)';
        const linkColor = getComputedStyle(probe).color;
        probe.remove();
        out.push({ theme: theme.id, id, ratio: ratio(cs.color, behindColor), underline: cs.textDecorationLine, underlineColor: cs.textDecorationColor === linkColor });
      }
    }
    return out;
  });
  expect(rows).toHaveLength(20);
  for (const r of rows) {
    expect(r.ratio, `${r.theme} ${r.id}`).toBeGreaterThanOrEqual(4.5);
    expect(r.underline, `${r.theme} ${r.id}`).toBe('underline');
    expect(r.underlineColor, `${r.theme} ${r.id}: the underline is --link`).toBe(true);
  }
});

test('C9. from 981 px up the header link is 24 px high and 4 to 6 px clear of the New Task row', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'the header link has its own line below 981 px (C7)');
  await boot(page, context, { [KEY]: '1' });
  for (const width of [981, 1100, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const m = await page.evaluate(() => {
      const link = document.getElementById('tryNewLink').getBoundingClientRect();
      const buttons = [...document.querySelectorAll('.header-actions button')].map((b) => b.getBoundingClientRect());
      return { height: link.height, bottom: link.bottom, top: link.top, buttonsTop: Math.min(...buttons.map((b) => b.top)), over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    expect(m.height, `${width}: a hit area of 24 px`).toBeGreaterThanOrEqual(24);
    expect(m.top, `${width}: inside the header`).toBeGreaterThanOrEqual(0);
    const clear = m.buttonsTop - m.bottom;
    expect(clear, `${width}: clear of the buttons (${clear.toFixed(1)} px)`).toBeGreaterThanOrEqual(4);
    expect(clear, `${width}: not far from them (${clear.toFixed(1)} px)`).toBeLessThanOrEqual(6);
    expect(m.over, `${width}: nothing scrolls sideways`).toBeLessThanOrEqual(0);
  }
});
