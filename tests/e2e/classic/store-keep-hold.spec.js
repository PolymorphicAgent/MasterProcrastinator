// v1.1.4, B33 (item 19): Keep writes the marker. v1.1.3's processor deletes nothing while hw.tasksSealBroken is within 24 h of now,
// because within that window a 1.1 tab may still put back a list that references a file the old tab's list dropped. Only a load wrote
// the marker, so a live answer left the window open: with a classic 1.0 tab and two 1.1 tabs C and D, C's Keep resealed the old tab's
// list and wrote no marker, C's next processor run could delete a due file that list dropped, and D's Put back then restored a
// reference to it. Chromium and Firefox (the engines the brief names); WebKit can't store a Blob in IndexedDB on the Windows side.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { fileIds, processNow, queueOf, QUEUE_KEY } from './queue-support.js';
import {
  answerQuestion, cardOf, expectQuestion, openClassic, openLive1, seedSealed, storedRaw, storedTitles, task, waitForLoaded,
} from './store-support.js';

guard(); // every page is in the test's context; classic 1.0 logs console lines but no errors

test('@smoke Keep writes the marker, so this tab\'s processor deletes nothing that another 1.1 tab\'s Put back restores', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'a Blob in IndexedDB does not store in WebKit on the Windows side (B33\'s E2E runs in Chromium and Firefox)');
  const T = task('t_kh1', 'Has a file', { attachments: [{ id: 'f_kh1', name: 'f_kh1.txt', type: 'text/plain' }] });
  const U = task('t_kh2', 'Plain');
  const entry = { id: 'f_kh1', notBefore: Date.now() + 60_000 }; // due in a minute
  await seedSealed(page, [T, U], {
    files: [{ id: 'f_kh1', name: 'f_kh1.txt', type: 'text/plain', text: 'x' }],
    local: { [QUEUE_KEY]: JSON.stringify([entry]) },
  });
  await page.clock.install(); // C's clock: time flows, and the test moves it
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  const d = await openClassic(context);
  const old = await openLive1(context);
  // classic 1.0 writes a list without T (in memory only: its own deleteTask would delete the file record itself)
  await old.evaluate(() => { state.tasks = state.tasks.filter((x) => x.title !== 'Has a file'); saveLocal(); });
  await expectQuestion(page);
  await expectQuestion(d);

  await answerQuestion(page, false); // C: Keep the other tab's list
  const marker = Number(await storedRaw(page, 'hw.tasksSealBroken'));
  const now = await page.evaluate(() => Date.now());
  expect(Math.abs(now - marker)).toBeLessThan(60_000); // a time near C's clock
  await expect.poll(() => storedTitles(page)).toEqual(['Plain']);

  await page.clock.fastForward('02:00'); // the entry is due now
  await processNow(page);
  expect(await fileIds(page)).toEqual(['f_kh1']); // the hold: nothing is deleted
  expect(await queueOf(page)).toEqual([entry]);

  await expectQuestion(d); // D's question is still about 1.0's list (C's Keep only sealed it)
  await answerQuestion(d, true); // D: Put back
  await expect.poll(() => storedTitles(d)).toEqual(['Has a file', 'Plain']);
  await expect(cardOf(d, 'Has a file')).toBeVisible();
  expect(await fileIds(d)).toEqual(['f_kh1']); // T is back, and its file's record exists
  await expect(cardOf(d, 'Has a file').locator('.attachment-pill')).toHaveCount(1);
});
