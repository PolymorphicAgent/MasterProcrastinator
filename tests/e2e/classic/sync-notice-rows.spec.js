// v1.1.2 (R6): the notice keeps one row per entry. A row is created on its entry's first setNotice and its text is updated in place after
// that; clearNotice removes only the row it names; a button that exists is never recreated. So a button that has focus keeps it
// when another entry arrives, and a screen reader is not told every entry again.
//
// The repro (LOOK-3): the saved tasks are unreadable, so the notice has its "Export raw data" button; the button gets focus; then file
// storage turns out to be unavailable (indexedDB.open never settles, and the page's fake clock passes the 5 s timeout), so a second
// entry arrives. Before, the notice rebuilt every row and the focused button was a new element.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { LOADED, waitForLoaded } from './store-support.js';

guard();

const UNREADABLE_TEXT = "Your saved tasks couldn't be read; nothing was changed.";
const FILES_NOTICE = "File storage isn't available right now, so icons and attachments can't be shown or added. Your tasks are safe. Reload to try again.";
const notice = (page) => page.locator('#notice');
const row = (page, id) => page.locator(`#notice [data-notice="${id}"]`);

/** Unreadable tasks, and an indexedDB.open that never settles on a fake clock that keeps time flowing. */
async function bootUnreadableAndSlowFiles(page) {
  await seed(page, { local: { noFirstVisit: 'true', lastLoadedVersion: LOADED, 'hw.tasks': '[{"id":"t_x","tit' } });
  await page.addInitScript(() => {
    IDBFactory.prototype.open = function () { return {}; };
  });
  await page.clock.install();
  await page.goto(CLASSIC_URL);
  await waitForLoaded(page);
  await expect(row(page, 'unreadable')).toContainText(UNREADABLE_TEXT);
}

test.describe('the notice keeps its rows', () => {
  test('a focused button keeps its focus when another entry arrives (and it is still the same element)', async ({ page }) => {
    await bootUnreadableAndSlowFiles(page);
    const button = row(page, 'unreadable').getByRole('button', { name: 'Export raw data' });
    await button.focus();
    await page.evaluate(() => { document.activeElement.dataset.mark = 'the first button'; });
    await expect(button).toBeFocused();

    await page.clock.fastForward(5100); // IndexedDB never answered: the "files" entry arrives
    await expect(row(page, 'files')).toContainText(FILES_NOTICE);
    await expect(row(page, 'unreadable')).toContainText(UNREADABLE_TEXT);
    await expect(button).toBeFocused();
    expect(await page.evaluate(() => document.activeElement.dataset.mark)).toBe('the first button');
    expect(await page.evaluate(() => [...document.querySelectorAll('#notice > *')].map((r) => r.dataset.notice))).toEqual(['unreadable', 'files']);
  });

  test('setNotice on an existing entry updates its text in place (the row and its button are the same elements), and the order stays', async ({ page }) => {
    await bootUnreadableAndSlowFiles(page);
    const kept = await page.evaluate(() => {
      const before = [...document.querySelectorAll('#notice > *')];
      const button = before[0].querySelector('button');
      setNotice('unreadable', 'A new text', { label: 'Export raw data', onClick: exportRawData });
      setNotice('sealBroken', NOTICE_SEAL_BROKEN);
      const after = [...document.querySelectorAll('#notice > *')];
      return {
        sameRow: after[0] === before[0],
        sameButton: after[0].querySelector('button') === button,
        text: after[0].querySelector('p').textContent,
        order: after.map((r) => r.dataset.notice),
        buttons: after[0].querySelectorAll('button').length,
      };
    });
    expect(kept).toEqual({ sameRow: true, sameButton: true, text: 'A new text', order: ['unreadable', 'sealBroken'], buttons: 1 });
  });

  test('clearNotice removes only the row it names; the others stay as they are, and the notice hides when the last one goes', async ({ page }) => {
    await bootUnreadableAndSlowFiles(page);
    const result = await page.evaluate(() => {
      setNotice('files', NOTICE_FILES);
      setNotice('sealBroken', NOTICE_SEAL_BROKEN);
      const rows = Object.fromEntries([...document.querySelectorAll('#notice > *')].map((r) => [r.dataset.notice, r]));
      clearNotice('files');
      const after = [...document.querySelectorAll('#notice > *')];
      const out = {
        order: after.map((r) => r.dataset.notice),
        unreadableSame: after[0] === rows.unreadable,
        sealSame: after[1] === rows.sealBroken,
        hiddenWithRows: document.getElementById('notice').hidden,
      };
      clearNotice('files'); // not there any more: nothing happens
      clearNotice('unreadable');
      clearNotice('sealBroken');
      out.hiddenWhenEmpty = document.getElementById('notice').hidden;
      out.rowsLeft = document.querySelectorAll('#notice > *').length;
      return out;
    });
    expect(result).toEqual({ order: ['unreadable', 'sealBroken'], unreadableSame: true, sealSame: true, hiddenWithRows: false, hiddenWhenEmpty: true, rowsLeft: 0 });
  });

  test('an entry that loses its action loses its button, one that gains an action gets one, and the button\'s click runs the entry\'s current action', async ({ page }) => {
    await bootUnreadableAndSlowFiles(page);
    const result = await page.evaluate(() => {
      window.__clicks = [];
      setNotice('files', NOTICE_FILES);
      const noButton = document.querySelectorAll('#notice [data-notice="files"] button').length;
      setNotice('files', NOTICE_FILES, { label: 'First', onClick: () => window.__clicks.push('first') });
      const button = document.querySelector('#notice [data-notice="files"] button');
      setNotice('files', NOTICE_FILES, { label: 'Second', onClick: () => window.__clicks.push('second') });
      const same = document.querySelector('#notice [data-notice="files"] button') === button;
      const label = button.textContent;
      button.click();
      setNotice('files', NOTICE_FILES);
      return { noButton, same, label, clicks: window.__clicks, buttonsLeft: document.querySelectorAll('#notice [data-notice="files"] button').length };
    });
    expect(result).toEqual({ noButton: 0, same: true, label: 'Second', clicks: ['second'], buttonsLeft: 0 });
    await expect(notice(page)).toBeVisible();
  });
});
