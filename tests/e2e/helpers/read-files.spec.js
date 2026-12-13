// readFiles (tests/helpers/seed.js) says more when it gives up (v1.1.4, item 23). In v1.1.3's full runs a stored file sometimes couldn't be read
// under load (NotReadableError) and the evidence couldn't tell a broken blob from a page that can no longer read any blob. When all three
// attempts fail with NotReadableError the message keeps its words ("failed with NotReadableError in all 3 attempts"), names the record whose
// read failed, and adds two probes: a fresh Blob read with blob.text() in the same page, and the same record read in a new page of the same
// context (the blank page of the app's origin that `seed` visits, closed afterwards). Each probe reports its own error by name.
//
// tests/e2e/infra/seed.spec.js (v1.1.5's until it merges) covers the retry itself and its counts and passes unchanged; this spec lives in
// a folder of its own for that reason. The failure is injected as seed.spec.js injects it: Blob.prototype.arrayBuffer rejects, first in the
// test's page only (page.addInitScript: the new page reads the record fine), then in every page of the context with Blob.prototype.text
// failing too (context.addInitScript: neither probe can read).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readFiles, seed } from '../../helpers/seed.js';

guard();

const FILES = [
  { id: 'f_first', name: 'first.txt', type: 'text/plain', text: 'first file' },
  { id: 'f_second', name: 'second.txt', type: 'text/plain', text: 'second file' },
];

/** Make every Blob.prototype.arrayBuffer call (and text, if asked) reject with a NotReadableError; count the arrayBuffer rejections. */
const inject = ({ text }) => {
  window.__injected = 0;
  Blob.prototype.arrayBuffer = function () {
    window.__injected++;
    return Promise.reject(new DOMException('injected read failure', 'NotReadableError'));
  };
  if (text) Blob.prototype.text = () => Promise.reject(new DOMException('injected text failure', 'NotReadableError'));
};

async function giveUp(page) {
  try {
    await readFiles(page);
  } catch (e) {
    return e.message;
  }
  throw new Error('readFiles was expected to give up');
}

test('the give-up message names the record, and says that a fresh blob reads and that the record reads in a new page', async ({ page }) => {
  await page.addInitScript(inject, { text: false }); // this page only
  await seed(page, { files: FILES });
  const pagesBefore = page.context().pages().length;
  const message = await giveUp(page);

  expect(message).toMatch(/failed with NotReadableError in all 3 attempts \(last: injected read failure\)/); // its words
  expect(message).toContain('The record whose read failed: "f_first"'); // the first record of the store, in id order
  expect(message).toMatch(/a fresh Blob read with blob\.text\(\) in the same page reads;/);
  expect(message).toMatch(/the same record read in a new page of the same context reads \(10 bytes\)\./); // 'first file'
  expect(await page.evaluate(() => window.__injected)).toBe(3); // one failed read per attempt: the probes add none (the fresh blob is read with text())
  expect(page.context().pages()).toHaveLength(pagesBefore); // the probe page is closed again
});

test('with every page of the context unable to read a blob, the message says neither does, with the error\'s name', async ({ page }) => {
  await page.context().addInitScript(inject, { text: true });
  await seed(page, { files: FILES });
  const pagesBefore = page.context().pages().length;
  const message = await giveUp(page);

  expect(message).toMatch(/failed with NotReadableError in all 3 attempts/);
  expect(message).toContain('The record whose read failed: "f_first"');
  expect(message).toMatch(/a fresh Blob read with blob\.text\(\) in the same page fails with NotReadableError: injected text failure;/);
  expect(message).toMatch(/the same record read in a new page of the same context fails with NotReadableError: injected read failure\./);
  expect(await page.evaluate(() => window.__injected)).toBe(3);
  expect(page.context().pages()).toHaveLength(pagesBefore);
});

test('a probe that fails reports its own error by name and does not hide the read\'s own error', async ({ page }) => {
  await page.addInitScript(inject, { text: false });
  // the probe page reads its record with get(): in every page of the context get() throws, which the main read (getAll) and the seed (put) never call
  await page.context().addInitScript(() => {
    IDBObjectStore.prototype.get = function () { throw new DOMException('injected get failure', 'UnknownError'); };
  });
  await seed(page, { files: FILES });
  const message = await giveUp(page);
  expect(message).toMatch(/failed with NotReadableError in all 3 attempts \(last: injected read failure\)/);
  expect(message).toMatch(/a fresh Blob read with blob\.text\(\) in the same page reads;/);
  expect(message).toMatch(/the same record read in a new page of the same context fails with UnknownError: injected get failure\./);
});
