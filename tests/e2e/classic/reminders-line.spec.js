// Classic's line about the reminders (v1.8.2, item 7; A12, D26; roadmap section 4.12). While "Stay on 1.1" is checked and `mp.reminders` parses to an
// object whose `enabled` is `true`, a line under the version choice says that reminders don't update here, with a link to the new version that keeps the
// choice. Classic reads that one field: it never writes the key, never reads the device key and asks the server nothing. `v1/ABOUT.md` gets one line on
// what the new version sends, whose link keeps the choice too.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   K1  the line not shown from the "Stay on 1.1" handler, or not from Settings' opening
//   K2  `enabled` read as truthy; the line shown whatever the radios say; a value that doesn't parse not caught
//   K3  the line not following "Open the new version", a refused write or "Try the new version"
//   K4  the link given the choice's own handler (it would clear `mp.classic`), or an href without `?v2`
//   K5  classic writing `mp.reminders`, or reading the device key
//   K6  the link given `.try-new` (no wrap: too wide at 390 px)
//   K7  the line of v1/ABOUT.md gone, or its link without `?v2`

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL, classicUrl } from '../../helpers/urls.js';
import { waitBooted } from '../app/support.js';
import { LOADED, noWebGL, sealedLocal, task, waitForLoaded } from './store-support.js';

guard();

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

const KEY = 'mp.reminders';
const DEVICE_KEY = 'mp.reminders.device';
const ON = JSON.stringify({ enabled: true, paused: false, includeTitles: false });
const DEVICE = JSON.stringify({ token: 'k'.repeat(43), deviceId: '0123456789abcdef', topic: 'classic-line-topic' });
const SENTENCE = "Reminders are set up in the new version, and they don't update while you stay on 1.1. Unless they're paused, they keep firing on their last "
  + 'schedule. To pause, resume or turn them off, open the new version and go to Settings › Notifications.';
const LINK = 'Open the new version without changing this choice';

/** Every use of storage by a page of classic (the new app's, after a link, is not counted): `[op, key]`. */
async function spy(context) {
  const uses = [];
  await context.exposeBinding('__lineSpy', (_source, op, key) => { uses.push([op, key]); });
  await context.addInitScript(() => {
    if (!location.pathname.startsWith('/v1/')) return;
    for (const name of ['getItem', 'setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        try { window.__lineSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
        return original.apply(this, args);
      };
    }
  });
  return uses;
}

async function boot(page, local = {}) {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal([task('t_line', 'Alpha')]), ...local } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
}

const line = (page) => page.locator('#classicReminders');
const openSettings = async (page) => {
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
};
const closeSettings = async (page) => {
  await page.locator('#closeSettingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();
};
const stay = (page) => page.locator('label', { hasText: 'Stay on 1.1' }).click();
const move = (page) => page.locator('label', { hasText: 'Open the new version' }).click();
const read = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);

test('K1. shown once "Stay on 1.1" is chosen, again after a reload and when it was stored: the sentence and the link', async ({ page }) => {
  await boot(page, { [KEY]: ON });
  await openSettings(page);
  await expect(line(page)).toBeHidden();
  await stay(page);
  await expect(line(page)).toBeVisible();
  await expect(line(page)).toHaveText(`${SENTENCE} ${LINK}`);
  await expect(line(page).getByRole('link', { name: LINK })).toHaveAttribute('href', '../?v2');
  // under the choice's own link, inside the choice
  expect(await line(page).evaluate((p) => [p.previousElementSibling?.id, p.closest('fieldset')?.classList.contains('choice-field')])).toEqual(['classicTryNew', true]);
  await page.reload();
  await waitForLoaded(page);
  await openSettings(page);
  await expect(line(page)).toBeVisible();

  // the reminders set up later (another tab of the new app) show at the next opening
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
  await closeSettings(page);
  await openSettings(page);
  await expect(line(page)).toBeHidden();
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, '{"enabled":true,"paused":true}']); // paused ones are set up too
  await closeSettings(page);
  await openSettings(page);
  await expect(line(page)).toBeVisible();
});

test('K2. hidden under the other choice, and for every value that is not an object with `enabled: true`', async ({ page }) => {
  await boot(page, { 'mp.classic': '1' });
  const values = [null, '{"enabled":false}', '{"enabled":"true"}', '{"enabled":1}', '{"paused":false}', '{}', '[true]', '[{"enabled":true}]', 'null', 'true', '"enabled"', '', '{', 'junk'];
  for (const value of values) {
    await page.evaluate(([k, v]) => (v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v)), [KEY, value]);
    await openSettings(page);
    await expect(page.locator('#classicStay'), String(value)).toBeChecked();
    await expect(line(page), String(value)).toBeHidden();
    await closeSettings(page);
  }
  // enabled, but the choice is the new version: hidden
  await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.removeItem('mp.classic'); }, [KEY, ON]);
  await openSettings(page);
  await expect(page.locator('#classicMove')).toBeChecked();
  await expect(line(page)).toBeHidden();
});

test('K3. it follows the choice: the other radio, "Try the new version", and a write that is refused', async ({ page, context }) => {
  await boot(page, { [KEY]: ON, 'mp.classic': '1' });
  await openSettings(page);
  await expect(line(page)).toBeVisible();
  await move(page);
  await expect(line(page)).toBeHidden();
  await stay(page);
  await expect(line(page)).toBeVisible();

  // a refused write puts the radios back, and the line with them
  const refuse = (on) => page.evaluate((refusing) => {
    if (refusing) {
      window.__real = { setItem: Storage.prototype.setItem, removeItem: Storage.prototype.removeItem };
      for (const name of ['setItem', 'removeItem']) Storage.prototype[name] = () => { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); };
    } else Object.assign(Storage.prototype, window.__real);
  }, on);
  const alerts = [];
  page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  await refuse(true);
  await move(page);
  await expect.poll(() => alerts.length).toBe(1);
  await expect(page.locator('#classicStay')).toBeChecked();
  await expect(line(page)).toBeVisible();
  await refuse(false);

  // "Try the new version" chooses the new version: with the navigation held back, the page shows that choice without the line
  await page.evaluate(() => document.getElementById('classicTryNew').addEventListener('click', (e) => e.preventDefault()));
  await page.locator('#classicTryNew').click();
  await expect(page.locator('#classicMove')).toBeChecked();
  await expect(line(page)).toBeHidden();
  expect(context.pages()).toHaveLength(1);
});

test('K4. the line\'s link opens the new version and keeps the choice', async ({ page }) => {
  await boot(page, { [KEY]: ON, 'mp.classic': '1' });
  await openSettings(page);
  await line(page).getByRole('link', { name: LINK }).click();
  await page.waitForURL((url) => url.pathname === '/' && url.search === '?v2');
  expect(await waitBooted(page)).toBe('ready');
  expect(await read(page, 'mp.classic')).toBe('1');
  expect(await read(page, KEY)).toBe(ON);
});

test('K5. classic reads the one key and writes neither, never reads the device key, and asks for nothing but its own files', async ({ page, context }) => {
  const uses = await spy(context);
  const requests = [];
  page.on('request', (r) => requests.push(new URL(r.url()).pathname));
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, ...sealedLocal([task('t_line', 'Alpha')]), [KEY]: ON, [DEVICE_KEY]: DEVICE, 'mp.classic': '1' } });
  requests.length = 0; // the seed's own page
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const reminderUses = () => uses.filter(([, key]) => key.startsWith(KEY));
  expect(reminderUses(), 'a load reads neither').toEqual([]);
  await openSettings(page);
  await expect(line(page)).toBeVisible();
  await move(page);
  await stay(page);
  await expect(line(page)).toBeVisible();
  await closeSettings(page);
  await expect.poll(() => reminderUses().length).toBeGreaterThanOrEqual(2);
  expect([...new Set(reminderUses().map(([op, key]) => `${op} ${key}`))]).toEqual([`getItem ${KEY}`]);
  expect([await read(page, KEY), await read(page, DEVICE_KEY)]).toEqual([ON, DEVICE]);
  expect(requests.filter((p) => !p.startsWith(classicUrl('')))).toEqual([]);
});

test('K6. at 390 and 320 px the line and its link wrap inside Settings, with no sideways scroll', async ({ page }) => {
  await boot(page, { [KEY]: ON, 'mp.classic': '1' });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await openSettings(page);
    await expect(line(page)).toBeVisible();
    await line(page).scrollIntoViewIfNeeded();
    const over = await page.evaluate(() => {
      const modal = document.getElementById('settingsModal');
      const inside = modal.getBoundingClientRect();
      const parts = [document.getElementById('classicReminders'), document.querySelector('#classicReminders a'), document.querySelector('#settingsModal .choice-field')];
      return {
        // the modal and every box in it that scrolls sideways
        scrolls: [modal, ...modal.querySelectorAll('*')].filter((el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth)
          .map((el) => el.id || el.className),
        outside: parts.flatMap((el) => [...el.getClientRects()]).filter((r) => r.left < inside.left - 0.5 || r.right > inside.right + 0.5 || r.right > window.innerWidth + 0.5).length,
        page: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(over, `${width} px`).toEqual({ scrolls: [], outside: 0, page: 0 });
    await closeSettings(page);
  }
});

test('K7. classic\'s About says what the new version sends, in a paragraph of its own, and its link keeps the choice', async ({ page }) => {
  await boot(page, { 'mp.classic': '1' });
  await openSettings(page);
  await page.locator('#settingsInfo').click();
  const paragraphs = page.locator('#readmeContent p');
  await expect(paragraphs.nth(1)).toHaveText('This version sends nothing. If you turn on reminders in the new version, that version sends your due times, your '
    + "ntfy topic and, only if you choose, your titles to this site's server: see Privacy in its About (open the new version, then Settings ⚙️ › About).");
  const link = paragraphs.nth(1).getByRole('link', { name: 'open the new version' });
  await expect(link).toHaveAttribute('href', '../?v2');
  await link.click();
  await page.waitForURL((url) => url.pathname === '/' && url.search === '?v2');
  expect(await waitBooted(page)).toBe('ready');
  expect(await read(page, 'mp.classic')).toBe('1');
});
