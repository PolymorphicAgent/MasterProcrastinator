// O3 (= B16): "export needs two clicks". Nobody has reproduced the owner's report yet (v1.1.4 records a timeboxed attempt
// on large fixtures). What the code does show: the export handler is a plain async function, so there is no busy state
// and no single-flight: every click starts a full export, and clicks made while one is still encoding each end in a
// download of their own. v1.1.4 makes export single-flight (the button is disabled and reads "Exporting…" while files
// are encoded, and one click gives one download). Each test is a test.fail() until then.
//
// The fixture has a 4 MB attachment, and an init script slows FileReader.readAsDataURL (the encoder classic uses) by
// 700 ms, so that the busy window is long enough to observe on any machine.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { seed } from '../../helpers/seed.js';
import { CLASSIC_URL } from '../../helpers/urls.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { tap } from './bugs1-support.js';

guard();

const task = {
  id: 't_o3',
  title: 'Big attachment',
  due: '',
  description: '',
  color: '#6d28d9',
  iconId: null,
  attachments: [{ id: 'f_o3big', name: 'big.bin', type: 'application/octet-stream' }],
  completed: false,
  createdAt: 1767225600000,
};

async function boot(page) {
  await page.addInitScript(() => {
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) {
      setTimeout(() => read.call(this, blob), 700);
    };
  });
  await seed(page, {
    local: { noFirstVisit: 'true', lastLoadedVersion: classicVersion(), 'hw.tasks': [task] },
    files: [{ id: 'f_o3big', name: 'big.bin', type: 'application/octet-stream', bytes: new Uint8Array(4 * 1024 * 1024) }],
  });
  await page.goto(CLASSIC_URL);
  await expect(page.locator('.todo-item')).toHaveCount(1);
}

test.fail('B16 (O3): while an export is encoding, the Export button is disabled and says so', async ({ page }) => {
  await boot(page);
  await tap(page.locator('#exportBtn'));
  await expect(page.locator('#exportBtn')).toBeDisabled({ timeout: 500 });
  await expect(page.locator('#exportBtn')).toHaveText(/Exporting…/, { timeout: 500 });
});

test.fail('B16 (O3): two clicks on Export in quick succession give one download', async ({ page }) => {
  const downloads = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await boot(page);
  await page.locator('#exportBtn').evaluate((btn) => {
    btn.click();
    btn.click();
  });
  await expect.poll(() => downloads.length, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(2000); // long enough for a second export (700 ms of encoding each) to land if one was started

  expect(downloads).toEqual(['todo-list.json']);
});
