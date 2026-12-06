// The seed helper: localStorage and IndexedDB (masterProcrastinator v1, store files) round trip, and the app boots on
// the seeded storage.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, readLocal, seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';

guard();

test('seed then read: localStorage values and file blobs', async ({ page }) => {
  await seed(page, {
    local: { 'hw.tasks': [{ id: 't_1', title: 'seeded' }], noFirstVisit: '1', skipped: null },
    files: [
      { id: 'f_b', name: 'b.txt', type: 'text/plain', text: 'héllo' },
      { id: 'f_a', name: 'a.bin', type: 'application/octet-stream', bytes: [0, 1, 2, 255] },
      { id: 'f_c', name: 'c.png', dataURL: 'data:image/png;base64,iVBORw0KGgo=' },
    ],
  });
  const local = await readLocal(page);
  expect(local['noFirstVisit']).toBe('1');
  expect(JSON.parse(local['hw.tasks'])).toEqual([{ id: 't_1', title: 'seeded' }]);
  expect('skipped' in local).toBe(false);
  expect(Object.keys(await readLocal(page, ['noFirstVisit']))).toEqual(['noFirstVisit']);

  const files = await readFiles(page);
  expect(files.map((f) => f.id)).toEqual(['f_a', 'f_b', 'f_c']);
  expect(files[0]).toMatchObject({ name: 'a.bin', type: 'application/octet-stream', size: 4 });
  expect(Buffer.from(files[0].base64, 'base64')).toEqual(Buffer.from([0, 1, 2, 255]));
  expect(files[1]).toMatchObject({ name: 'b.txt', type: 'text/plain' });
  expect(Buffer.from(files[1].base64, 'base64').toString('utf8')).toBe('héllo');
  expect(files[2]).toMatchObject({ type: 'image/png', name: 'c.png' });
});

test('seeding twice clears first (default) or keeps (clear: false)', async ({ page }) => {
  await seed(page, { local: { a: '1' }, files: [{ id: 'f_1', text: 'one' }] });
  await seed(page, { local: { b: '2' }, files: [{ id: 'f_2', text: 'two' }] });
  expect(Object.keys(await readLocal(page))).toEqual(['b']);
  expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_2']);
  await seed(page, { local: { c: '3' }, files: [{ id: 'f_3', text: 'three' }], clear: false });
  expect(Object.keys(await readLocal(page)).sort()).toEqual(['b', 'c']);
  expect((await readFiles(page)).map((f) => f.id)).toEqual(['f_2', 'f_3']);
});

test('classic boots on seeded storage and shows the seeded task', async ({ page }) => {
  await seed(page, {
    local: {
      'hw.tasks': [{ id: 't_1', title: 'A seeded task', due: '', description: '', color: '#7c3aed', iconId: null, attachments: [], completed: false, createdAt: 1700000000000 }],
      noFirstVisit: 'true',
      lastLoadedVersion: classicVersion(), // classic's VERSION object, stored as JSON
    },
  });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('#todoList')).toContainText('A seeded task');
});
