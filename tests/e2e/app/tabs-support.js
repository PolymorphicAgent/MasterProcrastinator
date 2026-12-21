// The two-tab rig of the new app's specs (v1.3.7: moved from list-tabs.spec.js, which imports it; task-tabs.spec.js uses it too). Not a spec itself.
//
// Two or three pages of one context at `/` (v2) and, through `openClassic`, classic 1.1 at `/v1/` (`CLASSIC_URL`). `holdStale` (an init script) keeps a page from
// hearing `storage` events: its list stays as it was drawn while storage moves on, which is the state of a page behind a background tab or a missed event.
//
//   openA(page, { stale })          the seed page becomes tab A (v2, ready)
//   openV2(context, { stale, spy }) a new page of the context at `/`, ready; `spy`: STORAGE_SPY from its first script
//   taskWrites(page)                the spy's log of the writes of `hw.tasks` and its seal
//   pageShown(page)                 a `pageshow` with `persisted` (what a page restored from the back/forward cache gets)
//   retitle(page, id, title)        `store.updateItem(id, { title })` in the page; resolves its status
//   STORAGE_SPY, holdStale, openClassic, spyLog   re-exported from classic/store-support.js, so a spec of the rig imports from one place

import { expect } from '@playwright/test';
import { REAL_URL } from '../../helpers/urls.js';
import { STORAGE_SPY, holdStale, openClassic, spyLog } from '../classic/store-support.js';
import { waitBooted } from './support.js';

export { STORAGE_SPY, holdStale, openClassic, spyLog };

/** Open the root (`REAL_URL`) in a new page of the context, ready. `stale`: it hears no `storage` event. `spy`: the Storage spy is on from its first script. */
export async function openV2(context, { stale = false, spy = false } = {}) {
  const page = await context.newPage();
  if (stale) await holdStale(page);
  if (spy) await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return page;
}

/** The seed page becomes tab A (v2, ready); `stale` as above. */
export async function openA(page, { stale = false } = {}) {
  if (stale) await holdStale(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

export const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');

/** `window.dispatchEvent(pageshow, persisted)`: what a page restored from the back/forward cache gets (it heard no storage event meanwhile). */
export const pageShown = (page) => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));

/** `store.updateItem(id, { title })` in the page; resolves its status. */
export const retitle = (page, id, title) => page.evaluate(async ([i, t]) => {
  const { boot } = await import('/src/main.js');
  return (await (await boot).store.updateItem(i, { title: t })).status;
}, [id, title]);
