// v1.1.4, item 14 (B4 and B17): the version notes. `onPageLoad` parses `lastLoadedVersion` inside try/catch: a value that is absent,
// isn't JSON, or isn't an object with a finite number `ver` counts as older, so the notes open once and the version is recorded; a
// stored version that is the same or newer shows nothing and writes nothing. The notes are fetched by a relative path,
// `version-readmes/<major>.<minor>.md`, and the dialog's title is that path. A failed write of `noFirstVisit` or `lastLoadedVersion` is
// silent, and the notes then show again at the next load. Since v1.1.6 the notes are the real file (VERSION 1.1,
// version-readmes/1.1.md): version-notes-support.js watches the request and lets it through.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { characterize } from '../../helpers/characterize.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { waitForLoaded } from './ready.js';
import { notesHeading, notesPath, watchVersionNotes } from './version-notes-support.js';

guard();

const dialog = (page) => page.locator('#readmeModal');
const VERSION_JSON = () => JSON.stringify(classicVersion());

/**
 * A localStorage whose writes of these keys throw, as a full storage does. The page assigns these two keys as properties
 * (`localStorage.lastLoadedVersion = ...`), which doesn't go through Storage.prototype.setItem, so the page's `localStorage` is a Proxy.
 */
const refuseKeys = (page, keys) => page.addInitScript((refused) => {
  const real = window.localStorage;
  const proxy = new Proxy(real, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
    set(target, prop, value) {
      if (refused.includes(prop)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      target[prop] = value;
      return true;
    },
  });
  Object.defineProperty(window, 'localStorage', { configurable: true, get: () => proxy });
}, keys);

async function load(page, base, local) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
  const requests = await watchVersionNotes(page);
  await seed(page, { local });
  await page.goto(base);
  await waitForLoaded(page);
  return { errors, requests };
}

characterize((base) => {
  for (const [name, stored] of [
    ['absent', undefined],
    ['garbage', 'garbage'],
    ['the string null', 'null'],
    ['an empty object', '{}'],
    ['an object whose ver is a string', '{"major":1,"minor":0,"ver":"1"}'],
    ['an object whose ver is null', '{"ver":null}'],
    ['an array', '[1,2]'],
    ['a number', '7'],
    ['an empty string', ''],
  ]) {
    test(`lastLoadedVersion ${name}: the notes open once, the version is recorded, and a reload shows nothing`, async ({ page }) => {
      const local = { noFirstVisit: 'true' };
      if (stored !== undefined) local.lastLoadedVersion = stored;
      const { errors, requests } = await load(page, base, local);

      await expect(dialog(page)).toBeVisible();
      await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
      await expect(page.locator('#readmeContent h1')).toHaveText(notesHeading());
      expect(requests).toHaveLength(1);
      expect(new URL(requests[0]).pathname).toBe(`${base}${notesPath()}`);
      expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
      expect(errors).toEqual([]);

      await page.locator('#closeReadmeBtn').click();
      await expect(dialog(page)).toBeHidden();
      await page.reload();
      await waitForLoaded(page);
      await page.waitForTimeout(300); // the notes, if they were going to open, do so after one fetch
      expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
      expect(requests).toHaveLength(1); // no second fetch
      expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
    });
  }

  test('a stored version that is the same shows nothing and writes nothing', async ({ page }) => {
    const sameAsCurrent = JSON.stringify({ ...classicVersion() });
    const { errors, requests } = await load(page, base, { noFirstVisit: 'true', lastLoadedVersion: sameAsCurrent });
    await page.waitForTimeout(300);
    expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
    expect(requests).toEqual([]);
    expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(sameAsCurrent);
    expect(errors).toEqual([]);
  });

  test('a stored version that is newer shows nothing and is left as it is', async ({ page }) => {
    const newer = '{"major":9,"minor":9,"ver":9.9}';
    const { errors, requests } = await load(page, base, { noFirstVisit: 'true', lastLoadedVersion: newer });
    await page.waitForTimeout(300);
    expect(await dialog(page).evaluate((d) => d.open)).toBe(false);
    expect(requests).toEqual([]);
    expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(newer);
    expect(errors).toEqual([]);
  });

  test('an older stored version shows the notes once and records the current one, in the stored format (the JSON of VERSION)', async ({ page }) => {
    const { requests } = await load(page, base, { noFirstVisit: 'true', lastLoadedVersion: '{"major":0,"minor":9,"ver":0.9}' });
    await expect(dialog(page)).toBeVisible();
    expect(requests).toHaveLength(1);
    expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBe(VERSION_JSON());
    expect((await readLocal(page, ['noFirstVisit'])).noFirstVisit).toBe('true');
  });

  test('a failed write of lastLoadedVersion is silent: no page error, and the notes show again at the next load', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    const requests = await watchVersionNotes(page);
    await seed(page, { local: { noFirstVisit: 'true' } });
    await refuseKeys(page, ['lastLoadedVersion']);
    await page.goto(base);
    await waitForLoaded(page);
    await expect(dialog(page)).toBeVisible();
    expect(errors).toEqual([]);
    expect((await readLocal(page, ['lastLoadedVersion'])).lastLoadedVersion).toBeUndefined();

    await page.reload();
    await waitForLoaded(page);
    await expect(dialog(page)).toBeVisible(); // not recorded, so shown again
    expect(requests).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  test('a failed write on a first visit is silent: the About page shows, no page error', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(`${e.name}: ${e.message}`));
    await refuseKeys(page, ['noFirstVisit', 'lastLoadedVersion']);
    await page.goto(base); // a fresh context: a first visit
    await waitForLoaded(page);
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
    expect(errors).toEqual([]);
    expect(await readLocal(page, ['noFirstVisit', 'lastLoadedVersion'])).toEqual({});
  });

  test('B17: the notes are fetched by a path relative to the page, and the dialog title is that path', async ({ page }) => {
    const { requests } = await load(page, base, { noFirstVisit: 'true' });
    await expect(dialog(page)).toBeVisible();
    const v = classicVersion();
    await expect(page.locator('#readmeDialogTitle')).toHaveText(`version-readmes/${v.major}.${v.minor}.md`);
    expect(new URL(requests[0]).pathname).toBe(`${base}version-readmes/${v.major}.${v.minor}.md`);
  });
});
