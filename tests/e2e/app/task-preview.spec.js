// The task dialog on the preview page (v1.3.7; roadmap sections 4.10 and 7): /next.html works on a COPY of the real profile and may write only its own database
// `mpPreview`. A new task with an attachment and an edit with a removed icon reach the copy's `kv` and `files` and nothing real; the dialog shows a record
// that exists only in `mpPreview`, read through the store's own file store. The test runs under the isolation fixture (tests/helpers/isolation.js): `page` is the
// seed and snapshot page and stays at SEED_URL, the preview page is another page of the context, and the fixture's call spy and snapshots judge that no real
// storage was written (the test also reads the real records back by hand at the end).
//
// The three Chromium projects (WebKit cannot store the Blob that the copy's `pre2` needs, so its preview store is read-only: `preview.spec.js` covers it).
//
// Mutation the test must fail on (shown once in a scratch copy, never committed; the progress Log names it):
//   `saveTask` opening the real database (`openFileStore`) instead of using `store.fileStore()` (the fixture's snapshot finds the new record in the real store)

import { guard } from '../../helpers/guard.js';
import { test, expect } from '../../helpers/isolation.js';
import { PREVIEW_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { WORDS } from '../../../src/ui/list-model.js';
import { TASK_WORDS } from '../../../src/ui/task-model.js';
import { flushPreview, noWebGL, openApp, openEdit, pickFiles, readPreview, realRecordIds, seedApp, taskDialog, waitBooted } from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const REAL_KEYS = ['hw.tasks', 'hw.tasksSeal', 'hw.sort', 'mp.settings', 'hw.schema', 'mp.pendingDeletes'];
const toastOf = (page) => page.locator('#toasts .toast, dialog .toast').first();
const copyList = async (p) => {
  expect(await flushPreview(p)).not.toBe('failed');
  return JSON.parse((await readPreview(p)).kv['hw.tasks']);
};

test('TP1. a new task with a file and an edit that removes an icon reach the preview copy only; the dialog shows a record that exists only there', async ({ page, context, isolation }) => {
  await seedApp(page, 'v1-classic-shared-files');
  const realKeys = await readLocal(page, REAL_KEYS);
  const realIds = await realRecordIds(page);
  await isolation.begin(page);
  const p = await openApp(context, (q) => q.goto(PREVIEW_URL));
  expect(await waitBooted(p)).toBe('ready');

  // a new task with an attachment
  await p.getByRole('button', { name: 'New task', exact: true }).click();
  const dialog = taskDialog(p);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Title', exact: true }).fill('Preview new');
  await pickFiles(p, TASK_WORDS.addFiles, { name: 'only-in-preview.txt', mimeType: 'text/plain', buffer: Buffer.from('preview bytes') });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toastOf(p)).toHaveText(`${WORDS.added('Preview new')}Undo`);
  let list = await copyList(p);
  expect(list[0].title).toBe('Preview new');
  const ref = list[0].attachments[0];
  expect(ref).toMatchObject({ name: 'only-in-preview.txt', type: 'text/plain' });
  const copy = await readPreview(p);
  expect(copy.files.find((f) => f.id === ref.id), "the record is in the preview's files").toMatchObject({ name: 'only-in-preview.txt', type: 'text/plain', size: 13 });

  // an edit that removes the icon of a task (a stored icon of the copy)
  const edit = await openEdit(p, 'Shares the icon only');
  await edit.getByRole('button', { name: TASK_WORDS.removeIcon, exact: true }).click();
  await edit.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(toastOf(p)).toHaveText(`${WORDS.saved('Shares the icon only')}Undo`);
  list = await copyList(p);
  expect(list.find((t) => t.id === 't_shared003').iconId).toBeNull();
  expect(list.find((t) => t.id === 't_shared001').iconId, 'the other tasks keep the shared icon').toBe('f_sharedico');

  // the dialog shows the record that only the copy holds: a pill that downloads it
  const again = await openEdit(p, 'Preview new');
  const pill = again.locator('.task-files a.attachment-pill');
  await expect(pill).toHaveAttribute('download', 'only-in-preview.txt');
  await expect(pill).toHaveAttribute('href', /^blob:/);
  await again.getByRole('button', { name: 'Cancel', exact: true }).click();

  // nothing real changed (the fixture judges it again at teardown, with the spy)
  await p.close();
  await isolation.pause(page);
  expect(await readLocal(page, REAL_KEYS)).toEqual(realKeys);
  const after = await realRecordIds(page);
  expect(after, 'no record of the preview reached the real store').toEqual(realIds);
  expect(after).not.toContain(ref.id);
});
