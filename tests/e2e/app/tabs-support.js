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
//
// v1.4.0 (events-tabs.spec.js) adds what a spec needs to drive classic 1.1 from the rig, so it imports from one place and the app's own `openEdit` keeps its name:
//   openClassicEdit(page, title)    classic's `openEdit` (the card's Edit button, the `Edit Task` dialog); fillClassicDialog(page, { title, due, description, color })
//   classicEdit(page, title, fields) openClassicEdit, fillClassicDialog, Save, and wait until the dialog is closed
//   classicCard(page, title), classicTitles(page), setChecked(locator, checked)   a classic card, every classic card's title (active list, then completed), a checkbox
//   storedItem(page, id)            the item of `hw.tasks` with this id (parsed), or undefined
//   freshContext(browser, testInfo, now)  a second, empty browser context of the same project (its viewport and touch), guarded, without WebGL, its clock fixed at `now`
//
// v1.4.1 (dates-tabs.spec.js) adds `addClassicTask(page, { title, due, description, color })`: classic's New Task, fill, Save (classic's `addTask`).
//
// v1.4.2 (move-tabs.spec.js) adds `classicDelete(page, title)` (the card's Delete, its confirm accepted; resolves the dialogs seen) and `classicDrag` (classic's `dragCard`: a card
// dropped above or below another).

import { expect } from '@playwright/test';
import { REAL_URL } from '../../helpers/urls.js';
import { createGuard } from '../../helpers/guard.js';
import { STORAGE_SPY, cardOf, holdStale, openClassic, spyLog } from '../classic/store-support.js';
import { addTask, answerDialogs, dragCard as classicDrag, fillDialog, openEdit as openClassicEdit, setChecked } from '../classic/tasks-support.js';
import { noWebGL, storedList, waitBooted } from './support.js';

export { STORAGE_SPY, holdStale, openClassic, spyLog, openClassicEdit, setChecked };
export { fillDialog as fillClassicDialog, cardOf as classicCard, addTask as addClassicTask, classicDrag };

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

/** The title of every card of a classic page: the active list, then the completed one. */
export const classicTitles = (page) => page.locator('.todo-item .title').allTextContents();

/** Edit a card of classic 1.1 through its dialog: open it, fill `fields` (title, due, description, color; `due: ''` clears the date), click Save and wait until the dialog is closed. */
export async function classicEdit(page, title, fields) {
  await openClassicEdit(page, title);
  await fillDialog(page, fields);
  await page.locator('#saveItemBtn').click();
  await expect(page.locator('#itemDialog')).toBeHidden();
}

/** Delete a card of classic 1.1 with its Delete button, accepting the confirm; resolves the dialogs seen (`{ type, message }`), after the card is gone. */
export async function classicDelete(page, title) {
  const dialogs = answerDialogs(page, true);
  await cardOf(page, title).locator('.delete-btn').click();
  await expect(cardOf(page, title)).toHaveCount(0);
  dialogs.stop();
  return dialogs;
}

/** The stored item with this id, parsed (`undefined` when there is none). */
export const storedItem = async (page, id) => (await storedList(page)).find((t) => t !== null && typeof t === 'object' && t.id === id);

/**
 * A second browser context of the project's own kind (its viewport, touch and agent), with the guard on, no WebGL and its clock fixed at `now`: for a test that
 * needs a profile that holds nothing. Resolves `{ context, guard }`; the test closes the context and calls `guard.assertClean()` in a `finally` block.
 */
export async function freshContext(browser, testInfo, now) {
  const { baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, locale } = testInfo.project.use;
  const context = await browser.newContext({ baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, locale, acceptDownloads: true });
  const handle = createGuard({ origin: baseURL }).attach(context);
  await handle.ready;
  await noWebGL(context);
  await context.clock.setFixedTime(now);
  return { context, guard: handle };
}
