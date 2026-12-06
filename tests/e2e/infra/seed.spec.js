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

// readFiles retries a blob read that fails with a NotReadableError (v1.1.1, item 13): the whole store again in a new
// transaction, 3 attempts at most, 100 ms apart. Any other error is thrown at once.
// `Blob.prototype.arrayBuffer` is made to reject from an init script, so the first `seed` navigation already has it.
// `window.__injected` counts the rejections the page made, `window.__reads` every call, so a test proves the failure
// really happened and that readFiles went back for more. `window.__getAlls` counts the `getAll` calls on the `files` store:
// readFiles makes one per attempt, so the count (taken as a delta around readFiles, see `readFilesCounted`) tells a retry that
// reads the store again from one that reuses the first result.
async function failBlobReads(page, { times, error }) {
  await page.addInitScript(({ times, error }) => {
    const original = Blob.prototype.arrayBuffer;
    window.__injected = 0;
    window.__reads = 0;
    window.__getAlls = 0;
    const originalGetAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...args) {
      if (this.name === 'files') window.__getAlls++;
      return originalGetAll.apply(this, args);
    };
    Blob.prototype.arrayBuffer = function () {
      window.__reads++;
      if (window.__injected < times) {
        window.__injected++;
        const e = error === 'NotReadableError' ? new DOMException('injected read failure', 'NotReadableError') : new TypeError('injected other failure');
        return Promise.reject(e);
      }
      return original.call(this);
    };
  }, { times, error });
}

/** readFiles, with the number of `getAll` calls it made on the files store (a delta: the seed's own work is not counted). */
async function readFilesCounted(page) {
  const count = () => page.evaluate(() => window.__getAlls);
  const before = await count();
  let files;
  let error;
  try {
    files = await readFiles(page);
  } catch (e) {
    error = e;
  }
  return { files, error, getAlls: (await count()) - before };
}

const TWO_FILES = [
  { id: 'f_1', name: 'one.txt', type: 'text/plain', text: 'one' },
  { id: 'f_2', name: 'two.txt', type: 'text/plain', text: 'two' },
];

test('readFiles retries once after a NotReadableError and returns the whole store', async ({ page }) => {
  await failBlobReads(page, { times: 1, error: 'NotReadableError' });
  await seed(page, { files: TWO_FILES });
  const { files, error, getAlls } = await readFilesCounted(page);
  expect(error).toBeUndefined();
  expect(files.map((f) => [f.id, Buffer.from(f.base64, 'base64').toString('utf8')])).toEqual([['f_1', 'one'], ['f_2', 'two']]);
  expect(await page.evaluate(() => window.__injected)).toBe(1); // the failure happened
  expect(await page.evaluate(() => window.__reads)).toBe(3); // 3 blob reads: the failed one (first pass), then the 2 of the second pass
  expect(getAlls).toBe(2); // and the store was read again, not the first result reused: one getAll per attempt
});

test('readFiles gives up after 3 NotReadableErrors 100 ms apart, and says so', async ({ page }) => {
  await failBlobReads(page, { times: 1e9, error: 'NotReadableError' });
  await seed(page, { files: [TWO_FILES[0]] });
  const started = Date.now();
  const { error, getAlls } = await readFilesCounted(page);
  expect(error?.message).toMatch(/failed with NotReadableError in all 3 attempts/);
  expect(Date.now() - started).toBeGreaterThanOrEqual(190); // two pauses of 100 ms
  expect(await page.evaluate(() => window.__injected)).toBe(3); // one read per attempt, not more
  expect(getAlls).toBe(3); // each attempt read the store in a new transaction
});

test('readFiles throws any other error at once', async ({ page }) => {
  await failBlobReads(page, { times: 1e9, error: 'TypeError' });
  await seed(page, { files: [TWO_FILES[0]] });
  const { error, getAlls } = await readFilesCounted(page);
  expect(error?.message).toMatch(/injected other failure/);
  expect(await page.evaluate(() => window.__injected)).toBe(1); // no retry
  expect(getAlls).toBe(1); // the store was read once
});
