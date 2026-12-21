// The task dialog beside other tabs (v1.3.7; roadmap section 4.4: a tab keeps only UI drafts, so a Save patches the FRESH item): a task another tab deleted is
// offered Save as new (every field of the copy read at the open, a fresh id, at the top) or Discard; another tab's reorder, rename, added or removed
// attachment is kept; the later save wins a field both changed. Two pages of one context: v2 and v2, and v2 and classic 1.1 at /v1/ (`CLASSIC_URL`, `openClassic`, its
// pages without WebGL). Real mode at `/`, the three Chromium projects.
//
// Mutations each test must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   TT1   Save as new ignoring `from` (the copy loses the seed's description and its unknown field)
//   TT1d  Save as new sending no `removeIds` (the copy keeps the attachment marked ✕)
//   TT1c  the new task's place a list of ids again (it lands after the id-less first task)
//   TT1b  no in-flight flag on the question (two clicks make two tasks and two sets of records)
//   TT5   the edit resolved by an index (or the JSON of the entry at the open-time index) instead of the id: Bravo, now at Charlie's old index, is renamed
//   TT5b  the dialog sending a repeated id's target as the id alone (the twin that now holds the id is renamed)
//   TT7   `patch.attachments` built from the dialog's view instead of `attachmentChanges` (the store refuses a list that would drop the attachment another tab added: the Save fails and the dialog stays)

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { STORAGE_SPY } from '../classic/store-support.js';
import { cardOf, renameIn } from '../classic/store-support.js';
import { answerDialogs } from '../classic/tasks-support.js';
import { fakeLog, fakes } from '../classic/inline-support.js';
import { sealOf } from '../../helpers/seal.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import {
  cardTitles, dragCard, noWebGL, openCardMenu, openEdit, pickFiles, realRecordIds, seedList, storeIdle, storedList, taskDialog,
} from './support.js';
import { openA, openClassic, openV2, taskWrites } from './tabs-support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const item = (id, title, extra = {}) => ({ id, title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, ...extra });
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const storedTitles = async (page) => (await storedList(page)).map((t) => t.title);
const classicTitles = (page) => page.locator('.todo-item .title').allTextContents();
const textFile = (name, text = name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text, 'utf8') });
const questionOf = (page) => page.getByRole('dialog', { name: TASK_WORDS.questionTitle, exact: true });
const fieldsOf = (dialog) => ({
  title: dialog.getByRole('textbox', { name: 'Title', exact: true }),
  description: dialog.getByRole('textbox', { name: /^Description/ }),
  save: dialog.getByRole('button', { name: 'Save', exact: true }),
});

const SEED = () => [
  item('t_a', 'Alpha', { description: 'original', zzFuture: { nested: [1, { a: 'b' }] } }),
  item('t_b', 'Bravo'),
  item('t_c', 'Charlie'),
];

/** Seed `list` and `files`, put the fakes (when `config`) and the Storage spy on, and make the seed page tab A (v2, ready). */
async function tabA(page, list, { files = [], config = null } = {}) {
  await seedList(page, list, { files });
  if (config !== null) await fakes(page, config);
  await page.addInitScript(STORAGE_SPY);
  await openA(page);
}

/** A has Alpha open in the dialog with a changed title and one staged file; B deletes Alpha from its menu; A's Save asks. Resolves `{ b, dialog, question, before }`. */
async function deletedUnderA(page, context, list = SEED(), { files = [], stage = null } = {}) {
  await tabA(page, list, { files, config: {} });
  const b = await openV2(context);
  const dialog = await openEdit(page, 'Alpha');
  await fieldsOf(dialog).title.fill('Alpha edited');
  await pickFiles(page, TASK_WORDS.addFiles, textFile('staged.txt'));
  const menu = await openCardMenu(b, 'Alpha');
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect.poll(() => storedTitles(b)).toEqual(list.map((t) => t.title).filter((t) => t !== 'Alpha'));
  const before = await realRecordIds(page);
  if (stage !== null) await stage(dialog);
  await fieldsOf(dialog).save.click();
  const question = questionOf(page);
  await expect(question).toBeVisible();
  await expect(question).toContainText(TASK_WORDS.questionText);
  return { b, dialog, question, before };
}

test('TT1. A edits a task that B deleted: Save asks; Save as new adds it first with a fresh id, its stamps, the seed\'s unknown field and the staged file', async ({ page, context }) => {
  const { dialog, question } = await deletedUnderA(page, context);
  const before = Date.now();
  await question.getByRole('button', { name: TASK_WORDS.saveAsNew, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.added('Alpha edited')}Undo`);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Alpha edited', 'Bravo', 'Charlie']);
  const made = list[0];
  expect(made.id).toMatch(/^t_/);
  expect(made.id).not.toBe('t_a');
  expect(made.description, 'every field of the copy read at the open').toBe('original');
  expect(made.zzFuture, 'an unknown field is kept').toEqual({ nested: [1, { a: 'b' }] });
  expect(made.createdAt).toBe(made.updatedAt);
  expect(made.createdAt).toBeGreaterThanOrEqual(before);
  expect(made.completedAt).toBeNull();
  expect(made.attachments.map((a) => a.name)).toEqual(['staged.txt']);
  expect(await realRecordIds(page), "the staged file's record is stored").toContain(made.attachments[0].id);
});

test('TT1d. a stored attachment marked ✕ before Save as new is not in the copy; the other stored attachment and the staged file are', async ({ page, context }) => {
  const ref = (id, name) => ({ id, name, type: 'text/plain' });
  const list = SEED();
  list[0].attachments = [ref('f_tt1dgone01', 'gone.txt'), ref('f_tt1dkeep01', 'keep.txt')];
  const files = [{ id: 'f_tt1dgone01', name: 'gone.txt', type: 'text/plain', text: 'g' }, { id: 'f_tt1dkeep01', name: 'keep.txt', type: 'text/plain', text: 'k' }];
  const { dialog, question } = await deletedUnderA(page, context, list, { files, stage: (d) => d.getByRole('button', { name: TASK_WORDS.removeFile('gone.txt'), exact: true }).click() });
  await expect(dialog.locator('.task-file.removing')).toHaveCount(1);
  await question.getByRole('button', { name: TASK_WORDS.saveAsNew, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  const made = (await storedList(page))[0];
  expect(made.title).toBe('Alpha edited');
  expect(made.attachments.map((a) => a.name), 'the marked one is gone, the unmarked one stays, the staged one is added').toEqual(['keep.txt', 'staged.txt']);
});

test('TT1c. Save as new adds the task first when the list starts with an id-less task', async ({ page, context }) => {
  const { id, ...idless } = item('x', 'Nameless');
  const { dialog, question } = await deletedUnderA(page, context, [idless, ...SEED()]);
  await question.getByRole('button', { name: TASK_WORDS.saveAsNew, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(await storedTitles(page)).toEqual(['Alpha edited', 'Nameless', 'Bravo', 'Charlie']);
});

test('TT1b. two clicks on Save as new in one task add one task and one set of records', async ({ page, context }) => {
  const { dialog, question } = await deletedUnderA(page, context);
  await question.getByRole('button', { name: TASK_WORDS.saveAsNew, exact: true }).evaluate((el) => { el.click(); el.click(); });
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  const list = await storedList(page);
  expect(list.filter((t) => t.title === 'Alpha edited'), 'one task').toHaveLength(1);
  expect(list).toHaveLength(3);
  // every attempt puts afresh: the first Save's file (cleaned up when the task proved missing) and the one of Save as new, and no third
  const puts = (await fakeLog(page, 'puts')).filter((id) => String(id).startsWith('f_'));
  expect(puts, 'one put for the first attempt and one for Save as new').toHaveLength(2);
  expect((await fakeLog(page, 'deletes')).filter((id) => String(id).startsWith('f_')), 'only the first attempt\'s record was deleted').toEqual([puts[0]]);
  expect(list[0].attachments.map((a) => a.id)).toEqual([puts[1]]);
});

test('TT2. Discard writes nothing, leaves no record and closes both dialogs', async ({ page, context }) => {
  const { dialog, question, before } = await deletedUnderA(page, context);
  await question.getByRole('button', { name: TASK_WORDS.discard, exact: true }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  await storeIdle(page);
  expect(await taskWrites(page), 'A wrote nothing').toEqual([]);
  expect(await storedTitles(page)).toEqual(['Bravo', 'Charlie']);
  await expect.poll(() => realRecordIds(page), 'the first attempt\'s record was cleaned up').toEqual(before);
  expect(await page.locator('.toast').count(), 'Discard says nothing').toBe(0);
});

test('TT3. Esc on the question goes back to the draft, with Save enabled; a second Save asks again', async ({ page, context }) => {
  const { dialog, question } = await deletedUnderA(page, context);
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(dialog).toBeVisible();
  const f = fieldsOf(dialog);
  await expect(f.title).toHaveValue('Alpha edited');
  await expect(dialog.locator('.task-file.new')).toHaveCount(1);
  await expect(f.save).toHaveText(TASK_WORDS.save);
  await expect(f.save).not.toHaveAttribute('aria-disabled', 'true');
  await expect(dialog).not.toHaveAttribute('aria-busy', 'true');
  await f.save.click();
  await expect(questionOf(page)).toBeVisible();
  await questionOf(page).getByRole('button', { name: TASK_WORDS.discard, exact: true }).click();
  await expect(taskDialog(page)).toHaveCount(0);
  expect(await taskWrites(page)).toEqual([]);
});

test('TT4. classic deletes the task: A\'s Save as new adds it and classic shows it; after classic\'s delete Discard writes nothing', async ({ page, context }) => {
  const SEED2 = () => [item('t_a', 'Alpha', { description: 'original' }), item('t_b', 'Bravo'), item('t_c', 'Charlie')];
  await tabA(page, SEED2());
  const classic = await openClassic(context);
  answerDialogs(classic, true);
  const dialog = await openEdit(page, 'Alpha');
  await fieldsOf(dialog).title.fill('Alpha edited');
  await cardOf(classic, 'Alpha').locator('.delete-btn').click();
  await expect.poll(() => storedTitles(page)).toEqual(['Bravo', 'Charlie']);
  await fieldsOf(dialog).save.click();
  await expect(questionOf(page)).toBeVisible();
  await questionOf(page).getByRole('button', { name: TASK_WORDS.saveAsNew, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha edited', 'Bravo', 'Charlie']);
  await expect.poll(() => classicTitles(classic), 'classic shows the new task').toEqual(['Alpha edited', 'Bravo', 'Charlie']);

  // the other answer, on the same pages: classic deletes the task again, A's dialog is Discarded
  const second = await openEdit(page, 'Bravo');
  await fieldsOf(second).title.fill('Bravo edited');
  await cardOf(classic, 'Bravo').locator('.delete-btn').click();
  await expect.poll(() => storedTitles(page)).toEqual(['Alpha edited', 'Charlie']);
  const writes = (await taskWrites(page)).length;
  await fieldsOf(second).save.click();
  await questionOf(page).getByRole('button', { name: TASK_WORDS.discard, exact: true }).click();
  await expect(second).toHaveCount(0);
  await storeIdle(page);
  expect((await taskWrites(page)).length, 'Discard wrote nothing').toBe(writes);
  expect(await storedTitles(page)).toEqual(['Alpha edited', 'Charlie']);
  await expect.poll(() => classicTitles(classic)).toEqual(['Alpha edited', 'Charlie']);
});

test('TT5. B reorders so that the edited task changes its index while A\'s dialog is open: A\'s edit lands on that task by id and B\'s order stays', async ({ page, context }) => {
  const seed = [item('t_a', 'Alpha'), item('t_b', 'Bravo', { description: 'bravo kept' }), item('t_c', 'Charlie'), item('t_d', 'Delta')];
  await tabA(page, seed);
  const b = await openV2(context);
  const dialog = await openEdit(page, 'Charlie');
  await fieldsOf(dialog).title.fill('Charlie edited');
  await dragCard(b, 'Delta', 'Alpha');
  await expect.poll(() => storedTitles(b)).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie']);
  await expect.poll(() => cardTitles(page, 'active'), 'A shows B\'s order behind the dialog: Charlie is now at index 3').toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie']);
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  await expect(toastOf(page)).toHaveText(`${WORDS.saved('Charlie edited')}Undo`);
  const list = await storedList(page);
  expect(list.map((t) => t.title)).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie edited']);
  expect(list.map((t) => t.id)).toEqual(['t_d', 't_a', 't_b', 't_c']);
  expect(JSON.stringify(list[2]), 'Bravo, which now holds the index Charlie had, is unchanged byte for byte').toBe(JSON.stringify(seed[1]));
  await expect.poll(() => cardTitles(page, 'active')).toEqual(['Delta', 'Alpha', 'Bravo', 'Charlie edited']);
});

test('TT5b. two tasks share an id and another writer deletes the first while A\'s dialog is open on it: A\'s Save asks, and the twin is not renamed', async ({ page, context }) => {
  await tabA(page, [item('t_x', 'First dup'), item('t_x', 'Second dup'), item('t_o', 'Other')]);
  const b = await openV2(context);
  const dialog = await openEdit(page, 'First dup');
  await fieldsOf(dialog).title.fill('Edited');
  const after = JSON.stringify([item('t_x', 'Second dup'), item('t_o', 'Other')]);
  await b.evaluate(([raw, seal]) => { localStorage.setItem('hw.tasksSeal', seal); localStorage.setItem('hw.tasks', raw); }, [after, sealOf(after)]);
  await expect.poll(() => cardTitles(page, 'active')).toEqual(['Second dup', 'Other']);
  await fieldsOf(dialog).save.click();
  const question = questionOf(page);
  await expect(question).toBeVisible();
  await expect(toastOf(page)).toHaveCount(0);
  expect(await storedTitles(page), 'the twin that now holds the id is not renamed').toEqual(['Second dup', 'Other']);
  await question.getByRole('button', { name: TASK_WORDS.discard, exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await storedTitles(page)).toEqual(['Second dup', 'Other']);
});

test('TT6. classic renames the task while A\'s dialog changes its description: both are kept', async ({ page, context }) => {
  await tabA(page, [item('t_a', 'Alpha', { description: 'original' }), item('t_b', 'Bravo')]);
  const classic = await openClassic(context);
  const dialog = await openEdit(page, 'Alpha');
  await fieldsOf(dialog).description.fill('new description');
  await renameIn(classic, 'Alpha', 'Alpha classic');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  const stored = (await storedList(page)).find((t) => t.id === 't_a');
  expect(stored).toMatchObject({ title: 'Alpha classic', description: 'new description' });
});

test('TT6b. both change the title: the later save wins', async ({ page, context }) => {
  await tabA(page, [item('t_a', 'Alpha'), item('t_b', 'Bravo')]);
  const classic = await openClassic(context);
  const dialog = await openEdit(page, 'Alpha');
  await fieldsOf(dialog).title.fill('Alpha v2');
  await renameIn(classic, 'Alpha', 'Alpha classic');
  await fieldsOf(dialog).save.click();
  await expect(dialog).toHaveCount(0);
  expect(await storedTitles(page)).toEqual(['Alpha v2', 'Bravo']);
});

const X = { id: 'f_ttxx00001', name: 'x.txt', type: 'text/plain' };
const Y = { id: 'f_ttyy00001', name: 'y.txt', type: 'text/plain' };
const ATT = () => [item('t_a', 'Alpha', { attachments: [X, Y] }), item('t_b', 'Bravo')];
const ATT_FILES = [{ ...X, text: 'x bytes' }, { ...Y, text: 'y bytes' }];
const attNames = async (page) => (await storedList(page)).find((t) => t.id === 't_a').attachments.map((a) => a.name);

for (const other of ['v2', 'classic']) {
  test(`TT7. attachments, B is ${other}: B's added attachment is kept beside A's removal and new file; an attachment B removed is not brought back`, async ({ page, context }) => {
    await tabA(page, ATT(), { files: ATT_FILES });
    const b = other === 'v2' ? await openV2(context) : await openClassic(context);
    if (other === 'classic') answerDialogs(b, true);
    /** B adds `name` to Alpha through its own dialog. */
    const add = async (name) => {
      if (other === 'v2') {
        const d = await openEdit(b, 'Alpha');
        await pickFiles(b, TASK_WORDS.addFiles, textFile(name));
        await fieldsOf(d).save.click();
        await expect(d).toHaveCount(0);
      } else {
        await cardOf(b, 'Alpha').locator('.edit-btn').click();
        await expect(b.locator('#itemDialog')).toBeVisible();
        await b.setInputFiles('#filesInput', textFile(name));
        await b.locator('#saveItemBtn').click();
        await expect(b.locator('#itemDialog')).toBeHidden();
      }
    };
    /** B removes `name` from Alpha. */
    const remove = async (name) => {
      if (other === 'v2') {
        const d = await openEdit(b, 'Alpha');
        await d.getByRole('button', { name: `Remove ${name}`, exact: true }).click();
        await fieldsOf(d).save.click();
        await expect(d).toHaveCount(0);
      } else {
        await cardOf(b, 'Alpha').locator('.attachment-pill', { hasText: name }).locator('.remove-attachment-btn').click();
      }
    };

    // B adds b.txt while A removes x.txt and adds a.txt
    let dialog = await openEdit(page, 'Alpha');
    await dialog.getByRole('button', { name: 'Remove x.txt', exact: true }).click();
    await pickFiles(page, TASK_WORDS.addFiles, textFile('a.txt'));
    await add('b.txt');
    await expect.poll(() => attNames(page)).toEqual(['x.txt', 'y.txt', 'b.txt']);
    await fieldsOf(dialog).save.click();
    await expect(dialog).toHaveCount(0);
    expect(await attNames(page), "B's attachment is kept, A's removal applied, A's file appended").toEqual(['y.txt', 'b.txt', 'a.txt']);

    // B removes y.txt, which A's dialog still shows: A's save does not bring it back
    dialog = await openEdit(page, 'Alpha');
    await expect(dialog.locator('.task-files li')).toHaveCount(3);
    await pickFiles(page, TASK_WORDS.addFiles, textFile('c.txt'));
    await remove('y.txt');
    await expect.poll(() => attNames(page)).toEqual(['b.txt', 'a.txt']);
    await fieldsOf(dialog).save.click();
    await expect(dialog).toHaveCount(0);
    expect(await attNames(page), 'y.txt stays removed').toEqual(['b.txt', 'a.txt', 'c.txt']);
  });
}
