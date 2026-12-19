// The new app's list beside other tabs (v1.3.6, items 17 to 19; roadmap section 4.4: a tab keeps only UI drafts): every action finds its item at the click
// on the FRESH list, so another tab's write is kept and a task another tab deleted is `missing`; an Undo is a compare-and-swap per field, so it never
// overwrites what another tab changed since; a tab that heard of another tab's write mid-drag draws it only after the drop. Two pages of one context:
// v2 and v2, v2 and classic 1.1 (at the root, `openClassic`, its pages without WebGL) and, desktop only, v2 and classic 1.0.
//
// `holdStale` (an init script) keeps a page from hearing `storage` events: its list stays as it was drawn while storage moves on, which is the
// state of a page behind a background tab or a missed event. Real mode on /real.html; the three Chromium projects.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   LT5  `undoDuplicate` without its compare-and-swap (the renamed copy is removed)
//   LT6  a redraw during a drag (the ghost goes), or the deferred change drawn at `onEnd` before the move settles (the dropped card returns to its old slot)
//   LT7  `blockedReason` without the `pendingForeign` branch (the checkboxes carry no description; the Undo is not refused with its sentence)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import {
  STORAGE_SPY, countQuestions, holdStale, openClassic, openLive1, questionsAsked, renameIn, spyLog, cardOf,
} from '../classic/store-support.js';
import { fakes, setFake } from '../classic/inline-support.js';
import { setChecked, answerDialogs } from '../classic/tasks-support.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { cardOfApp, cardTitles, dragCard, listState, noWebGL, openCardMenu, seedList, storedList, waitBooted } from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const FOUR = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), item('t_d', 'Delta')];

const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const chkOf = (page, title) => cardOfApp(page, title).first().getByRole('checkbox', { name: WORDS.markComplete(title), exact: true });
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);
const storedTitlesAre = (page, expected) => expect.poll(async () => (await storedList(page)).map((t) => t.title), { message: 'the stored list' }).toEqual(expected);
const rawList = async (page) => (await readLocal(page, ['hw.tasks']))['hw.tasks'];
const classicTitles = (page) => page.locator('.todo-item .title').allTextContents();

/** Open /real.html in a new page of the context, ready. `stale`: it hears no `storage` event. `spy`: the Storage spy is on from its first script. */
async function openV2(context, { stale = false, spy = false } = {}) {
  const page = await context.newPage();
  if (stale) await holdStale(page);
  if (spy) await page.addInitScript(STORAGE_SPY);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  return page;
}

/** The seed page becomes tab A (v2, ready); `stale` as above. */
async function openA(page, { stale = false } = {}) {
  if (stale) await holdStale(page);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
}

const taskWrites = async (page) => (await spyLog(page)).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal');

/** `window.dispatchEvent(pageshow, persisted)`: what a page restored from the back/forward cache gets (it heard no storage event meanwhile). */
const pageShown = (page) => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));

/** `store.updateItem(id, { title })` in the page; resolves its status. */
const retitle = (page, id, title) => page.evaluate(async ([i, t]) => {
  const { boot } = await import('/src/main.js');
  return (await (await boot).store.updateItem(i, { title: t })).status;
}, [id, title]);

test('LT1. a task deleted in tab A: stale tab B says so for a complete and for a delete, writes nothing, and shows the list after pageshow', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await openA(page);
  const b = await openV2(context, { stale: true, spy: true });
  await titlesAre(b, 'active', ['Alpha', 'Bravo']);

  const menu = await openCardMenu(page, 'Alpha');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.deleted('Alpha')}Undo`);
  await titlesAre(page, 'active', ['Bravo']);
  const after = await rawList(page);
  expect(JSON.parse(after).map((t) => t.title)).toEqual(['Bravo']);
  await titlesAre(b, 'active', ['Alpha', 'Bravo']); // B did not hear

  // B: a complete
  const box = chkOf(b, 'Alpha');
  await box.click();
  await expect(toastOf(b)).toHaveText(WORDS.missing);
  await expect(toastOf(b)).toHaveClass(/toast-error/);
  await expect(box).not.toBeChecked();
  // B: a delete (its menu, its own toast)
  const menuB = await openCardMenu(b, 'Alpha');
  await menuB.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(toastOf(b)).toHaveText(WORDS.missing);
  expect(await taskWrites(b), 'B wrote nothing').toEqual([]);
  expect(await rawList(page), 'the stored list is what A left').toBe(after);

  // B comes back from the back/forward cache: it reads again and shows the stored list
  await pageShown(b);
  await titlesAre(b, 'active', ['Bravo']);
  expect(await rawList(page)).toBe(after);
});

test('LT2. a reorder in a stale v2 tab and a rename in classic: both are kept', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie')]);
  await openA(page, { stale: true });
  const classic = await openClassic(context);
  await countQuestions(classic);
  await expect(classic.locator('.todo-item')).toHaveCount(3);
  await renameIn(classic, 'Bravo', 'Bravo renamed');
  await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie']); // the v2 tab heard nothing
  await dragCard(page, 'Alpha', 'Charlie');
  await expect(toastOf(page)).toHaveText(`${WORDS.moved}Undo`);
  await storedTitlesAre(page, ['Bravo renamed', 'Alpha', 'Charlie']);
  await expect.poll(() => classicTitles(classic)).toEqual(['Bravo renamed', 'Alpha', 'Charlie']);
  expect(await questionsAsked(classic), 'classic asks nothing: a v2 write carries its seal').toBe(0);
});

test('LT3. classic saves an edit of a task that v2 deleted as a new task, and v2 shows it', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie')]);
  await openA(page);
  const classic = await openClassic(context);
  const dialogs = answerDialogs(classic, true);
  await cardOf(classic, 'Bravo').locator('.edit-btn').click();
  await expect(classic.locator('#itemDialog')).toBeVisible();
  await classic.locator('#titleInput').fill('Bravo edited');
  const menu = await openCardMenu(page, 'Bravo');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.deleted('Bravo')}Undo`);
  await storedTitlesAre(page, ['Alpha', 'Charlie']);
  await classic.locator('#saveItemBtn').click();
  await expect(classic.locator('#itemDialog')).toBeHidden();
  expect(dialogs.map((d) => d.message)).toEqual(['This task was deleted in another tab. Save your changes as a new task?']);
  await expect.poll(async () => (await storedList(page)).map((t) => t.title).sort()).toEqual(['Alpha', 'Bravo edited', 'Charlie']);
  await expect.poll(async () => (await cardTitles(page, 'active')).slice().sort(), { message: 'v2 shows the new task' }).toEqual(['Alpha', 'Bravo edited', 'Charlie']);
});

test('LT4. a v2 complete, then classic renames and un-completes the task: the Undo says it was changed and keeps classic\'s edit', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await openA(page);
  const classic = await openClassic(context);
  await chkOf(page, 'Alpha').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed('Alpha')}Undo`);
  await toastOf(page).hover(); // the pointer rests on the toast: its timer is paused while classic works
  await expect(cardOf(classic, 'Alpha').locator('.check')).toBeChecked();
  await renameIn(classic, 'Alpha', 'Alpha renamed');
  await setChecked(cardOf(classic, 'Alpha renamed').locator('.check'), false);
  await expect.poll(async () => (await storedList(page)).find((t) => t.id === 't_a')).toMatchObject({ title: 'Alpha renamed', completed: false });
  await titlesAre(page, 'active', ['Alpha renamed', 'Bravo']);
  await expect(toastOf(page), 'the toast and its Undo are still there').toHaveText(`${WORDS.completed('Alpha')}Undo`);
  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText(WORDS.undoChanged);
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  const stored = (await storedList(page)).find((t) => t.id === 't_a');
  expect(stored).toMatchObject({ title: 'Alpha renamed', completed: false });
  await titlesAre(page, 'active', ['Alpha renamed', 'Bravo']);
});

test('LT5. a v2 duplicate, then classic renames the copy: the Undo keeps the copy; an unchanged copy is removed', async ({ page, context }) => {
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await openA(page);
  const classic = await openClassic(context);
  let menu = await openCardMenu(page, 'Alpha');
  await menu.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.duplicated('Alpha (copy)')}Undo`);
  await toastOf(page).hover();
  await expect(cardOf(classic, 'Alpha (copy)')).toHaveCount(1);
  await renameIn(classic, 'Alpha (copy)', 'Copy renamed');
  await titlesAre(page, 'active', ['Alpha', 'Copy renamed', 'Bravo']);
  await undoButton(page).click();
  await expect(toastOf(page)).toHaveText(WORDS.undoChanged);
  await storedTitlesAre(page, ['Alpha', 'Copy renamed', 'Bravo']);
  await titlesAre(page, 'active', ['Alpha', 'Copy renamed', 'Bravo']);

  // the copy of Bravo is left as it is: its Undo removes it, and classic follows
  await page.mouse.move(0, 0);
  menu = await openCardMenu(page, 'Bravo');
  await menu.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(toastOf(page)).toHaveText(`${WORDS.duplicated('Bravo (copy)')}Undo`);
  await expect(cardOf(classic, 'Bravo (copy)')).toHaveCount(1);
  await undoButton(page).click();
  await storedTitlesAre(page, ['Alpha', 'Copy renamed', 'Bravo']);
  await expect.poll(() => classicTitles(classic)).toEqual(['Alpha', 'Copy renamed', 'Bravo']);
});

for (const other of ['v2', 'classic']) {
  test(`LT6. another tab's write during a drag (v2 and ${other}): the drag goes on, the drop lands, both writes are stored and the card never goes back`, async ({ page, context }) => {
    await seedList(page, FOUR());
    await openA(page);
    let rename;
    if (other === 'v2') {
      const b = await openV2(context);
      rename = async () => { expect(await retitle(b, 't_b', 'Bravo renamed')).toBe('written'); };
    } else {
      const classic = await openClassic(context);
      rename = () => renameIn(classic, 'Bravo', 'Bravo renamed');
    }
    await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    const dragActive = () => page.evaluate(async () => (await import('/src/ui/pointer-drag.js')).dragActive());

    await dragCard(page, 'Alpha', 'Delta', { hold: true });
    await expect(page.locator('.drag-ghost')).toHaveCount(1);
    expect(await dragActive()).toBe(true);
    await rename();
    await storedTitlesAre(page, ['Alpha', 'Bravo renamed', 'Charlie', 'Delta']);
    await expect.poll(() => listState(page).then((s) => s.deferred), { message: 'the page heard of it and holds the draw back' }).toBe(true);
    expect(await dragActive(), 'the drag is still on').toBe(true);
    await expect(page.locator('.drag-ghost'), 'the ghost is still there: no removed end').toHaveCount(1);
    await titlesAre(page, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']); // nothing drawn mid-drag

    // record where the dropped card is after every DOM mutation from the drop on
    await page.evaluate(() => {
      const ul = document.querySelector('#list .active-cards');
      window.__slots = [];
      window.__observer = new MutationObserver(() => {
        window.__slots.push([...ul.children].filter((li) => li.classList.contains('card')).findIndex((li) => li.getAttribute('data-key') === 't_a'));
      });
      window.__observer.observe(ul, { childList: true, subtree: true, attributes: true, characterData: true });
    });
    await page.mouse.up();
    await expect(toastOf(page)).toHaveText(`${WORDS.moved}Undo`);
    await storedTitlesAre(page, ['Bravo renamed', 'Charlie', 'Alpha', 'Delta']);
    await titlesAre(page, 'active', ['Bravo renamed', 'Charlie', 'Alpha', 'Delta']); // the other tab's change shows after the drop
    await expect.poll(() => listState(page).then((s) => s.deferred)).toBe(false);
    expect(await dragActive()).toBe(false);
    await expect(page.locator('.drag-ghost')).toHaveCount(0);
    const slots = await page.evaluate(() => { window.__observer.disconnect(); return window.__slots; });
    expect(slots.length, 'the drop and the settled move mutated the list').toBeGreaterThan(0);
    expect(slots, 'the dropped card never returned to its old slot (0)').not.toContain(0);
    expect(slots).not.toContain(-1);
    expect(slots.at(-1)).toBe(2);
  });
}

test('LT7. classic 1.0 writes the list: v2 holds a foreign write it cannot back up, blocks its checkboxes and refuses the Undo, writing nothing', async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'classic 1.0 runs in Chromium only, in the desktop project (compat-live1.spec.js and store.spec.js say why)');
  await seedList(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  await fakes(page, {});
  await page.addInitScript(STORAGE_SPY);
  await openA(page);
  await chkOf(page, 'Alpha').click();
  await expect(toastOf(page)).toHaveText(`${WORDS.completed('Alpha')}Undo`);
  await toastOf(page).hover();
  await titlesAre(page, 'completed', ['Alpha']);

  // the backup of v2's own list can't be stored from now on, so a foreign write cannot be adopted
  await setFake(page, { putFail: 'all' });
  const old = await openLive1(context); // 1.0 boots on the list v2 wrote
  await old.evaluate(() => document.querySelector('.todo-item .edit-btn').click());
  await expect(old.locator('#itemDialog')).toBeVisible();
  await old.locator('#titleInput').fill('edited by classic 1.0');
  await old.evaluate(() => document.getElementById('saveItemBtn').click());
  await expect(old.locator('#itemDialog')).toBeHidden();
  const pending = () => page.evaluate(async () => {
    const { boot } = await import('/src/main.js');
    return (await boot).store.state().pendingForeign !== null;
  });
  const heard = await expect.poll(pending, { timeout: 3000 }).toBe(true).then(() => true, () => false);
  if (!heard) await page.evaluate(async () => (await (await import('/src/main.js')).boot).store.resync()); // no `storage` event in 3 s: the page-shown check
  await expect.poll(pending).toBe(true);

  const writesBefore = (await spyLog(page)).length;
  const box = chkOf(page, 'Bravo');
  await expect(box).toHaveAttribute('aria-disabled', 'true');
  await expect(box).toHaveAccessibleDescription(WORDS.foreign);
  await expect(toastOf(page), 'the Undo toast is still shown').toHaveText(`${WORDS.completed('Alpha')}Undo`);
  // Ctrl+Z runs the shown Undo: the store refuses it with its own sentence, and nothing is written
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('ControlOrMeta+z');
  await expect(toastOf(page)).toHaveText(WORDS.foreign);
  await expect(toastOf(page)).toHaveClass(/toast-error/);
  // a forced click on a checkbox says the same, and leaves it as it was
  await box.click({ force: true });
  await expect(toastOf(page)).toHaveText(WORDS.foreign);
  await expect(box).not.toBeChecked();
  expect((await spyLog(page)).slice(writesBefore).filter((w) => w.key === 'hw.tasks' || w.key === 'hw.tasksSeal'), 'nothing was written').toEqual([]);
  await titlesAre(page, 'completed', ['Alpha']);
});
