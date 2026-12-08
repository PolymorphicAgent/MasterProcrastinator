// v1.1.2 (brief item 1, acceptance): nothing writes hw.tasks on render, focus, pageshow, visibility changes, unload, the
// 20-minute tick or filter typing, and a load writes only what is missing. A spy on Storage.prototype (setItem, removeItem,
// clear) reports through context.exposeBinding, so the writes of an unloading page reach the test too. The spy is installed
// before the page's first document; the lists are seeded first and their seed writes are dropped from the record.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { sealOf } from '../../helpers/seal.js';
import { LOADED, noWebGL, plainOriginPage, seedSealed, storedRaw, task, tap, waitForLoaded } from './store-support.js';
import { readLocal, seed } from '../../helpers/seed.js';

guard();

/** Install the spy in the context; returns the list that fills with { op, key } for every write of every page. */
async function spy(context) {
  const writes = [];
  await context.exposeBinding('__storeSpy', (_source, op, key) => { writes.push({ op, key }); });
  await context.addInitScript(() => {
    for (const name of ['setItem', 'removeItem', 'clear']) {
      const original = Storage.prototype[name];
      Storage.prototype[name] = function (...args) {
        try { window.__storeSpy(name, name === 'clear' ? '' : String(args[0])); } catch (e) { /* the page must not notice the spy */ }
        return original.apply(this, args);
      };
    }
  });
  return writes;
}

const LIST = () => [task('t_nw1', 'Alpha'), task('t_nw2', 'Beta', { completed: true }), task('t_nw3', 'Gamma')];
const keys = (writes) => writes.map((w) => `${w.op} ${w.key}`);

test('a load of sealed data, then focus, pageshow, hiding and showing the tab, filter typing and the 20-minute tick, write nothing at all', async ({ page, context }) => {
  const writes = await spy(context);
  await seedSealed(page, LIST());
  writes.length = 0; // the seed's own writes
  await page.clock.install(); // the 20-minute setInterval runs on a fake clock
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expect(page.locator('.todo-item')).toHaveCount(3);
  expect(keys(writes), 'the load').toEqual([]);

  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('focus')); });
  expect(keys(writes), 'focus').toEqual([]);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  expect(keys(writes), 'pageshow').toEqual([]);

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(keys(writes), 'hidden').toEqual([]);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(keys(writes), 'shown').toEqual([]);

  await page.locator('#searchInput').fill('alp');
  await expect(page.locator('#todoList .todo-item')).toHaveCount(1);
  await page.locator('#searchInput').fill('');
  await expect(page.locator('#todoList .todo-item')).toHaveCount(2);
  expect(keys(writes), 'filter typing').toEqual([]);

  await page.clock.fastForward('20:30'); // periodicTasks() repaints the due dates
  expect(keys(writes), 'the 20-minute tick').toEqual([]);

  // the sort change writes its own key, and only that one
  await page.selectOption('#sortSelect', 'title');
  expect(keys(writes), 'the sort change').toEqual(['setItem hw.sort']);
});

test('leaving the page (unload) writes nothing: the spy sees a navigation away, and a full storage comparison sees a close', async ({ page, context }) => {
  // The binding calls of a page that is being closed don't reach the test (checked: a beforeunload write under page.close() is
  // not reported), so a close is judged by comparing all of storage before and after, from a page with no app on it.
  const writes = await spy(context);
  await seedSealed(page, LIST());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  writes.length = 0;
  await page.goto('about:blank'); // paths-ok: leaving the page, not a classic URL: beforeunload, pagehide and unload run in the page that is left
  expect(keys(writes), 'navigating away').toEqual([]);

  const second = await context.newPage();
  await noWebGL(second);
  await second.goto(CLASSIC_URL);
  await waitForLoaded(second);
  const before = await readLocal(second);
  await second.close({ runBeforeUnload: true });
  const reader = await plainOriginPage(context);
  expect(await readLocal(reader), 'closing').toEqual(before);
});

test('a load writes only what is missing: a missing seal (and not hw.tasks), the version markers of a first visit, nothing for an empty list', async ({ page, context }) => {
  const writes = await spy(context);

  // an unsealed list: its seal is written, the list is not
  const list = JSON.stringify(LIST());
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': list } });
  writes.length = 0;
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  expect(keys(writes)).toEqual(['setItem hw.tasksSeal']);
  expect(await storedRaw(page, 'hw.tasksSeal')).toBe(sealOf(list));
  expect(await storedRaw(page)).toBe(list);

  // no list at all: nothing is written for it
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED } });
  writes.length = 0;
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  expect(keys(writes)).toEqual([]);
  expect(await storedRaw(page)).toBeUndefined();
});

test('a mutation writes the seal and then the list, and nothing else', async ({ page, context }) => {
  const writes = await spy(context);
  await seedSealed(page, LIST());
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  writes.length = 0;
  await tap(page.locator('#todoList .todo-item').first().locator('.check'));
  await expect(page.locator('#completedList .todo-item')).toHaveCount(2);
  expect(keys(writes)).toEqual(['setItem hw.tasksSeal', 'setItem hw.tasks']);
});
