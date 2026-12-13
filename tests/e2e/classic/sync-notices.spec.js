// v1.1.2 (brief items 6 and 14): unreadable data and the notice.
//   - An unreadable hw.tasks is never written. Classic sets state.unreadable, shows "Your saved tasks couldn't be read; nothing was
//     changed." with an "Export raw data" button, and blocks every mutation (New Task, `n`, the checkbox, drop, import, Clear
//     completed, Edit, Delete, Duplicate). Settings and themes still work.
//   - "Export raw data" (frozen) reads each key's raw string at the click and includes only the keys that are unreadable then
//     (hw.tasks, the themes key), labelled by key name; never any other key, never mp.reminders*. If none is unreadable it says so
//     in an alert and writes no file.
//   - An unreadable hw.mp_custom_themes_v1 blocks the theme saves that would write it: the refused save asks to export the raw data.
//     Entries that aren't objects with a string id are skipped on display and kept as they are on a patch write.
//   - The notice is one element at the top of the main area, in theme variables, with buttons that get their handlers with
//     addEventListener (item 14). The broken seal on load shows its own text there.

import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { LOADED, answer, cardOf, listenStorage, plainOriginPage, raw, seedSealed, storedRaw, task, waitForLoaded, writeKey } from './store-support.js';

guard();

const UNREADABLE_TEXT = "Your saved tasks couldn't be read; nothing was changed.";
const SEAL_BROKEN_TEXT = "Another tab running an older version changed your tasks. Close the site's other tabs, then reload.";
const THEMES_QUESTION = "Your saved custom themes couldn't be read, so this change wasn't saved. Export the raw data?";
const notice = (page) => page.locator('#notice');
const L1 = () => [task('t_z1a', 'Alpha'), task('t_z1b', 'Beta', { completed: true })];

async function bootCorrupt(page, { tasks = '[{"id":"t_x","tit', extra = {} } = {}) {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': tasks, ...extra } });
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
}

/** Click and collect the file that a download produces: { name, json }. */
async function downloadOf(page, click) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  const path = await download.path();
  return { name: download.suggestedFilename(), text: fs.readFileSync(path, 'utf8') };
}

test.describe('the unreadable notice', () => {
  test('a corrupt hw.tasks on load: one notice element at the top of the main area, with the text and an Export raw data button', async ({ page }) => {
    await bootCorrupt(page);
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText(UNREADABLE_TEXT);
    await expect(notice(page).getByRole('button', { name: 'Export raw data' })).toHaveCount(1);
    await expect(page.locator('#notice')).toHaveCount(1);
    // the first element of the main area
    expect(await page.evaluate(() => document.querySelector('main').firstElementChild.id)).toBe('notice');
    // no inline handler (the CSP forbids them): its buttons are wired with addEventListener
    expect(await page.evaluate(() => [...document.querySelectorAll('#notice, #notice *')].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((n) => n.startsWith('on')))).toEqual([]);
    await expect(page.locator('#todoList .todo-item')).toHaveCount(0);
  });

  test('every mutation is blocked: New Task, n, the checkbox, Edit, Duplicate, Delete, Clear completed, Import and a drop; settings and themes still work', async ({ page, context }) => {
    await seedSealed(page, L1());
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    const dialogs = answer(page, true);
    const other = await plainOriginPage(context);
    await listenStorage(page);
    await writeKey(other, 'hw.tasks', '[oops');
    await page.waitForFunction(() => state.unreadable === true);
    await expect(notice(page)).toContainText(UNREADABLE_TEXT); // live too
    await expect(page.locator('.todo-item .title')).toHaveText(['Alpha', 'Beta']); // the last readable list stays on screen

    await page.locator('#newItemBtn').click();
    await page.keyboard.press('n');
    await cardOf(page, 'Alpha').locator('.check').click();
    await cardOf(page, 'Alpha').locator('.edit-btn').click();
    await cardOf(page, 'Alpha').locator('.duplicate-btn').click();
    await cardOf(page, 'Alpha').locator('.delete-btn').click();
    await page.locator('#clearCompletedBtn').click();
    await page.setInputFiles('#importFile', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: 1, tasks: [{ id: 't_imp', title: 'Imported' }] })) });
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    await cardOf(page, 'Alpha').locator('.drag-handle').dispatchEvent('dragstart', { dataTransfer });
    await page.locator('#completedList').dispatchEvent('drop', { dataTransfer, clientY: 5 });
    await cardOf(page, 'Alpha').locator('.drag-handle').dispatchEvent('dragend', { dataTransfer });
    await page.waitForTimeout(300);
    await expect(page.locator('#itemDialog')).toBeHidden();
    expect(dialogs).toEqual([]); // none of them asked anything: they are refused before any prompt
    expect(await storedRaw(page)).toBe('[oops'); // never written
    await expect(page.locator('.todo-item .title')).toHaveText(['Alpha', 'Beta']);

    // settings and themes still work
    await page.locator('#settingsBtn').click();
    await expect(page.locator('#settingsModal')).toBeVisible();
    await page.locator('#particlesToggle').evaluate((el) => el.click());
    await expect.poll(() => storedRaw(page, 'hw.particles')).toBe('0');
    await page.evaluate(() => selectTheme('soft-light'));
    expect(await storedRaw(page, 'hw.mp_active_theme_v1')).toBe('soft-light');
  });

  test('the notice goes when another tab writes a readable list with a matching seal (the tab adopts it, without a question)', async ({ page, context }) => {
    await seedSealed(page, L1());
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    const dialogs = answer(page, true);
    const other = await plainOriginPage(context);
    await writeKey(other, 'hw.tasks', '[oops');
    await expect(notice(page)).toContainText(UNREADABLE_TEXT);
    const fixed = raw([task('t_z1c', 'Repaired')]);
    await writeKey(other, 'hw.tasksSeal', sealOf(fixed)); // what a 1.1 writer does: the seal first, then the list
    await writeKey(other, 'hw.tasks', fixed);
    await expect(page.locator('.todo-item .title')).toHaveText(['Repaired']);
    await expect(notice(page)).toBeHidden();
    expect(await page.evaluate(() => state.unreadable)).toBe(false);
    expect(dialogs).toEqual([]);
  });
});

test.describe('Export raw data', () => {
  test('it exports only the unreadable keys, labelled by key name, and never the reminder device key', async ({ page }) => {
    const secret = JSON.stringify({ token: 'tk_SECRET_TOKEN_123', deviceId: 'dev_1', topic: 'mp-secret-topic-xyz' });
    await bootCorrupt(page, { tasks: '[{"id":"t_x","tit', extra: { 'mp.reminders.device': secret, 'mp.reminders': '{"enabled":true}', 'hw.sort': 'title' } });
    const before = Date.now();
    const out = await downloadOf(page, () => notice(page).getByRole('button', { name: 'Export raw data' }).click());
    const file = JSON.parse(out.text);
    expect(Object.keys(file)).toEqual(['rawExport', 'exportedAt', 'keys']);
    expect(file.rawExport).toBe(1);
    expect(Date.parse(file.exportedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(file.keys).toEqual({ 'hw.tasks': '[{"id":"t_x","tit' });
    expect(out.name).toBe(`master-procrastinator-raw-${file.exportedAt.slice(0, 10)}.json`);
    expect(out.text).not.toContain('tk_SECRET_TOKEN_123');
    expect(out.text).not.toContain('mp-secret-topic-xyz');
    expect(out.text).not.toContain('title'); // hw.sort's value: no other key
  });

  test('both unreadable keys are exported, each under its own name', async ({ page }) => {
    await bootCorrupt(page, { tasks: '{"not":"an array"}', extra: { 'hw.mp_custom_themes_v1': '[1, 2' } });
    const out = await downloadOf(page, () => notice(page).getByRole('button', { name: 'Export raw data' }).click());
    expect(JSON.parse(out.text).keys).toEqual({ 'hw.tasks': '{"not":"an array"}', 'hw.mp_custom_themes_v1': '[1, 2' });
  });

  test('with nothing unreadable it says so in an alert and writes no file', async ({ page }) => {
    await seedSealed(page, L1());
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    const dialogs = answer(page, true);
    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.evaluate(() => exportRawData());
    await expect.poll(() => dialogs.length).toBe(1);
    expect(dialogs[0].type).toBe('alert');
    expect(dialogs[0].message).toMatch(/nothing to export/);
    await page.waitForTimeout(300);
    expect(downloads).toEqual([]);
  });
});

test.describe('unreadable custom themes', () => {
  const theme = (id, name) => ({ id, name, vars: { '--bg': '#101010', '--text': '#ffffff', '--surface': '#202020', '--primary': '#aa00aa', '--accent': '#00aaaa' }, particles: { h: 1, s: 1, l: 0.5, opacity: 0.4 } });

  async function bootWithThemes(page, themes) {
    await seedSealed(page, L1(), { local: { 'hw.mp_custom_themes_v1': themes } });
    const warnings = [];
    page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    return warnings;
  }

  test('a refused theme write asks whether to export the raw data; Yes exports, the stored text is untouched', async ({ page }) => {
    const warnings = await bootWithThemes(page, '[{"id":"custom_cut","na');
    expect(warnings.some((w) => w.startsWith('Failed to load custom themes:'))).toBe(true);
    const seen = [];
    page.on('dialog', async (d) => { seen.push({ type: d.type(), message: d.message() }); await d.accept(); });
    const out = await downloadOf(page, () => page.evaluate(() => deleteCustomTheme('custom_cut')));
    expect(seen.map((d) => d.message)).toEqual(['Delete this custom theme?', THEMES_QUESTION]);
    expect(JSON.parse(out.text).keys).toEqual({ 'hw.mp_custom_themes_v1': '[{"id":"custom_cut","na' });
    expect(await storedRaw(page, 'hw.mp_custom_themes_v1')).toBe('[{"id":"custom_cut","na');
  });

  test('answering No to the question exports nothing; a save through the editor\'s own writer is refused the same way', async ({ page }) => {
    await bootWithThemes(page, '{"not":"a list"}');
    const seen = [];
    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    page.on('dialog', async (d) => { seen.push(d.message()); await d.dismiss(); });
    await page.evaluate(() => commitThemeSave({ name: 'Mine', vars: { '--bg': '#101010' }, particles: { h: 1, s: 1, l: 0.5, opacity: 0.4 } }, null));
    await expect.poll(() => seen.length).toBe(1);
    expect(seen).toEqual([THEMES_QUESTION]);
    await page.waitForTimeout(300);
    expect(downloads).toEqual([]);
    expect(await storedRaw(page, 'hw.mp_custom_themes_v1')).toBe('{"not":"a list"}');
  });

  test('entries that are not themes are skipped on display and kept as they are when a theme is deleted', async ({ page }) => {
    const list = [theme('custom_z_before', 'Before'), null, 5, { name: 'no id' }, theme('custom_z_after', 'After')];
    const warnings = await bootWithThemes(page, JSON.stringify(list));
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'Before' })).toHaveCount(1);
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'After' })).toHaveCount(1);
    expect(warnings.filter((w) => w.startsWith('Failed to load custom themes:'))).toHaveLength(1);
    answer(page, true);
    await page.evaluate(() => deleteCustomTheme('custom_z_before'));
    // the three entries that are not themes stay exactly as they were, in place; the other theme stays value for value
    await expect.poll(async () => JSON.parse(await storedRaw(page, 'hw.mp_custom_themes_v1'))).toEqual([null, 5, { name: 'no id' }, theme('custom_z_after', 'After')]);
    await expect(page.locator('#theme-presets .theme-tile', { hasText: 'Before' })).toHaveCount(0);
  });
});

test.describe('the broken seal on load', () => {
  test('the notice tells the user to close the other tabs and reload; the marker is written', async ({ page }) => {
    const list = L1();
    await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), 'hw.tasks': raw(list), 'hw.tasksSeal': '9:12345678' } });
    const dialogs = answer(page, true);
    await page.goto(CLASSIC_URL);
    await waitForLoaded(page);
    await expect(notice(page)).toContainText(SEAL_BROKEN_TEXT);
    await expect(notice(page).locator('button')).toHaveCount(0);
    expect(await storedRaw(page, 'hw.tasksSealBroken')).toMatch(/^\d+$/);
    expect(dialogs).toEqual([]);
    expect(await page.evaluate(() => state.unreadable)).toBe(false);
  });
});

test.describe('the notice keeps the feel of classic (theme variables only)', () => {
  for (const [id, label] of [['midnight', 'Midnight'], ['soft-light', 'Soft Light']]) {
    test(`${label}: the notice's colors are the theme's variables`, async ({ page }) => {
      await bootCorrupt(page, { extra: { 'hw.mp_active_theme_v1': id } });
      await expect(notice(page)).toBeVisible();
      const probe = await page.evaluate(() => {
        const read = (css) => {
          const el = document.createElement('span');
          el.style.color = css;
          document.body.appendChild(el);
          const value = getComputedStyle(el).color;
          el.remove();
          return value;
        };
        const style = getComputedStyle(document.getElementById('notice'));
        return {
          edge: style.borderLeftColor, accent: read('var(--accent)'),
          border: style.borderTopColor, borderVar: read('var(--border)'),
          text: style.color, textVar: read('var(--text)'),
          radius: style.borderTopLeftRadius,
        };
      });
      expect(probe.edge).toBe(probe.accent);
      expect(probe.border).toBe(probe.borderVar);
      expect(probe.text).toBe(probe.textVar);
      expect(parseFloat(probe.radius)).toBeGreaterThanOrEqual(14); // rounded like the list panels
    });
  }

  // Every project, the narrow ones too: the notice is a row of the main area's grid, so it sits below the header and spans the
  // list panels, and no further. (Classic's page is wider than the mobile screen, so this is the box in page coordinates.)
  test("the notice's box: below the header, and no further right than the list panels", async ({ page }) => {
    await bootCorrupt(page);
    await expect(notice(page)).toBeVisible();
    const box = await page.evaluate(() => {
      const rect = (el) => el.getBoundingClientRect();
      const n = rect(document.getElementById('notice'));
      const header = rect(document.querySelector('.app-header'));
      const panels = [...document.querySelectorAll('.list-panel')].map(rect);
      return { noticeTop: n.top, noticeRight: n.right, noticeWidth: n.width, headerBottom: header.bottom, panelsRight: Math.max(...panels.map((r) => r.right)), panels: panels.length };
    });
    expect(box.panels).toBe(2);
    expect(box.noticeWidth).toBeGreaterThan(0);
    expect(box.noticeTop).toBeGreaterThanOrEqual(box.headerBottom - 0.5);
    expect(box.noticeRight).toBeLessThanOrEqual(box.panelsRight + 0.5);
  });

  test('the two themes give the notice different colors (it follows the theme)', async ({ page }) => {
    await bootCorrupt(page);
    const edge = () => page.evaluate(() => getComputedStyle(document.getElementById('notice')).borderLeftColor);
    await page.evaluate(() => applyThemeToDOM(getThemeById('midnight')));
    const dark = await edge();
    await page.evaluate(() => applyThemeToDOM(getThemeById('soft-light')));
    expect(await edge()).not.toBe(dark);
  });
});
