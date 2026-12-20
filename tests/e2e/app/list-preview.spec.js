// The list on the preview page (v1.3.6; roadmap section 4.10): /next.html works on a COPY of the real profile and may write only its own database
// `mpPreview`. Every action of the list (complete, delete and Undo, duplicate, colour, a drag, a sort change) is a store write on the copy, and the
// sort is read through the preview's own storage, never the real one. Every test runs under the isolation fixture (tests/helpers/isolation.js): `page` is
// the seed and snapshot page and stays at SEED_URL, each preview page is another page of the context, and the fixture's call spy and snapshots judge that
// no real storage was written (this spec also reads the real keys back by hand).
//
// The three Chromium projects (WebKit cannot store the Blob that the copy's `pre2` needs, so its preview store is read-only: `preview.spec.js` covers it).
//
// Mutation each test must fail on (shown once in a scratch copy, never committed; the progress Log names it):
//   PL2  `createSortControl({ local: adapters.local })` in src/main.js (the sort of the REAL profile shows in the preview, and the bar opens)

import { guard } from '../../helpers/guard.js';
import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { WORDS } from '../../../src/ui/list-model.js';
import {
  cardOfApp, cardTitles, dragCard, flushPreview, listState, noWebGL, openApp, openCardMenu, readPreview, seedList, waitBooted,
} from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const FOUR = () => [item('t_a', 'Alpha'), item('t_b', 'Bravo'), item('t_c', 'Charlie'), item('t_d', 'Delta')];
const REAL_KEYS = ['hw.tasks', 'hw.tasksSeal', 'hw.sort', 'mp.settings', 'hw.schema', 'mp.pendingDeletes'];

const openPreview = (context) => openApp(context, (p) => p.goto(PREVIEW_URL));
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const undoButton = (page) => page.locator('.toast').getByRole('button', { name: 'Undo', exact: true });
const titlesAre = (page, section, expected) => expect.poll(() => cardTitles(page, section), { message: `the ${section} cards` }).toEqual(expected);

/** The preview copy's `hw.tasks`, parsed, once the copy has been written back. */
async function copyList(p) {
  expect(await flushPreview(p)).not.toBe('failed');
  return JSON.parse((await readPreview(p)).kv['hw.tasks']);
}
const copyTitles = async (p) => (await copyList(p)).map((t) => t.title);
const copySettings = async (p) => {
  await flushPreview(p);
  const raw = (await readPreview(p)).kv['mp.settings'];
  return raw === undefined ? null : JSON.parse(raw);
};

test('PL1. complete, delete and Undo, duplicate, colour, a drag and a sort change reach the preview copy and nothing real', async ({ page, context, isolation }) => {
  await seedList(page, FOUR());
  const realBefore = await readLocal(page, REAL_KEYS);
  await isolation.begin(page);
  const p = await openPreview(context);
  await titlesAre(p, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);

  // complete
  await cardOfApp(p, 'Alpha').first().getByRole('checkbox').click();
  await expect(toastOf(p)).toHaveText(`${WORDS.completed('Alpha')}Undo`);
  await titlesAre(p, 'completed', ['Alpha']);
  expect((await copyList(p)).find((t) => t.id === 't_a')).toMatchObject({ completed: true });

  // delete, then Undo
  let menu = await openCardMenu(p, 'Bravo');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect(toastOf(p)).toHaveText(`${WORDS.deleted('Bravo')}Undo`);
  expect(await copyTitles(p)).toEqual(['Alpha', 'Charlie', 'Delta']);
  await undoButton(p).click();
  await titlesAre(p, 'active', ['Bravo', 'Charlie', 'Delta']);
  expect(await copyTitles(p)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);

  // duplicate
  menu = await openCardMenu(p, 'Charlie');
  await menu.getByRole('menuitem', { name: 'Duplicate', exact: true }).click();
  await expect(toastOf(p)).toHaveText(`${WORDS.duplicated('Charlie (copy)')}Undo`);
  expect(await copyTitles(p)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Charlie (copy)', 'Delta']);

  // colour
  menu = await openCardMenu(p, 'Delta');
  await menu.getByRole('menuitemradio', { name: 'Red', exact: true }).click();
  await expect(toastOf(p)).toHaveText(`${WORDS.colorSet}Undo`);
  expect((await copyList(p)).find((t) => t.id === 't_d').color).toBe('#f87171');

  // a drag
  await dragCard(p, 'Delta', 'Bravo');
  await expect(toastOf(p)).toHaveText(`${WORDS.moved}Undo`);
  await expect.poll(() => copyTitles(p)).toEqual(['Alpha', 'Delta', 'Bravo', 'Charlie', 'Charlie (copy)']);

  // a sort change
  await p.getByRole('button', { name: 'More options', exact: true }).click();
  await p.getByRole('menuitem', { name: /^Sort…/ }).click();
  await p.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('title');
  await expect.poll(async () => (await copySettings(p))?.sort ?? null).toBe('title');
  await titlesAre(p, 'active', ['Bravo', 'Charlie', 'Charlie (copy)', 'Delta']);

  // the real profile is what it was
  expect(await readLocal(page, REAL_KEYS)).toEqual(realBefore);
});

test('PL2. the sort is read through the preview\'s own storage: a later change of the real hw.sort does not show in the preview', async ({ page, context, isolation }) => {
  await seedList(page, FOUR());
  await isolation.begin(page);
  let p = await openPreview(context);
  await titlesAre(p, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  await expect(p.locator('#search-bar')).toBeHidden();
  expect(await flushPreview(p)).not.toBe('failed'); // the copy exists
  await p.close();
  // the real page learns of a sort now, between two preview phases (the fixture is paused for this one real write)
  await isolation.pause(page);
  await page.evaluate(() => localStorage.setItem('hw.sort', 'title'));
  await isolation.begin(page);

  p = await openPreview(context);
  await titlesAre(p, 'active', ['Alpha', 'Bravo', 'Charlie', 'Delta']); // stored order: the copy has no sort
  const state = await listState(p);
  expect(state).toMatchObject({ sort: 'manual', sortStored: false, searchOpen: false });
  await expect(p.locator('#search-bar')).toBeHidden();
  // a change writes mp.settings into the preview copy only
  await p.getByRole('button', { name: 'More options', exact: true }).click();
  await p.getByRole('menuitem', { name: /^Sort…/ }).click();
  await p.getByRole('combobox', { name: 'Sort', exact: true }).selectOption('dueDesc');
  await expect.poll(async () => (await copySettings(p))?.sort ?? null).toBe('dueDesc');
  expect(await listState(p)).toMatchObject({ sort: 'dueDesc', sortStored: true });
  const real = await readLocal(page, ['hw.sort', 'mp.settings']);
  expect(real['hw.sort'], 'the real key is the one the test wrote').toBe('title');
  expect(real['mp.settings'], 'the real profile has no mp.settings').toBeUndefined();
});
