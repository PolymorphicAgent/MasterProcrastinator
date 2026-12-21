// Classic at /v1/ (v1.3.0, brief item 13). Since the switch-over (v1.3.9) classic 1.1 lives only at /v1/ (the snapshot of v1/), over the origin's one
// storage: localStorage and IndexedDB `masterProcrastinator` are the origin's, so the page needs no data of its own.
//
// This spec is not a characterized one (it names V1_URL on purpose; tests/unit/characterization-set.test.js does not list it).
//
//   1  classic at /v1/ is self-contained: with the version notes and About shown, every same-origin request of the page is made
//      under /v1/ (nothing of the new app's root is fetched from it), and the files that make it work are among them.
//      Runs in every engine (@smoke).
//
// Changes on purpose at the switch-over (v1.3.9, item 19): tests 2 to 4 (two classic tabs at / and /v1/, the version notes across both paths, a
// file stored by one path shown by the other) are retired with the second classic copy; "the new app at / beside classic at /v1/" is
// list-tabs.spec.js and task-tabs.spec.js (REAL_URL beside CLASSIC_URL) and switch-over.spec.js's S7.

import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { guard } from '../../helpers/guard.js';
import { V1_DIR, classicPathIn } from '../../helpers/paths.js';
import { sealedLocal } from '../../helpers/seal.js';
import { seed } from '../../helpers/seed.js';
import { V1_URL } from '../../helpers/urls.js';
import { notesHeading, notesPath } from './version-notes-support.js';
import { VERSION_1_0, task, waitForLoaded } from './store-support.js';

guard();

const dialog = (page) => page.locator('#readmeModal');
const OLD_USER = () => ({ noFirstVisit: 'true', lastLoadedVersion: JSON.stringify(VERSION_1_0) });

test('classic at /v1/ is self-contained: the notes, About and every file come from /v1/', { tag: '@smoke' }, async ({ page, baseURL }) => {
  const ABOUT_H1 = /^# (.+)$/m.exec(fs.readFileSync(classicPathIn(V1_DIR, 'ABOUT.md'), 'utf8'))[1].trim();
  // A known user of classic 1.0 with one task that has no icon (so img/placeholder.png is what its card loads); no files.
  await seed(page, { local: { ...OLD_USER(), ...sealedLocal([task('t_c1one', 'One')]) } });

  // The recorder comes after seed() returns: the seed page's own requests are made before it exists, so nothing is excepted.
  const origin = new URL(baseURL).origin;
  const paths = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin) paths.push(url.pathname);
  });

  await page.goto(V1_URL);
  await waitForLoaded(page);
  await expect(dialog(page)).toBeVisible(); // the notes of the upgrade from 1.0
  await expect(page.locator('#readmeDialogTitle')).toHaveText(notesPath());
  await expect(page.locator('#readmeContent h1')).toHaveText(notesHeading());
  await page.locator('#closeReadmeBtn').click();
  await expect(dialog(page)).toBeHidden();
  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#settingsInfo').click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('#readmeDialogTitle')).toHaveText('ℹ️ About');
  await expect(page.locator('#readmeContent h1')).toHaveText(ABOUT_H1);
  await expect(page.locator('.todo-item .icon')).toHaveAttribute('src', /placeholder\.png$/);

  expect(paths.length, 'the recorder saw the page load').toBeGreaterThan(10);
  expect(paths.filter((p) => !p.startsWith('/v1/')), 'a same-origin request outside /v1/').toEqual([]);
  for (const wanted of ['js/app.js', 'css/styles.css', 'vendor/fonts/2026-12-05/fonts.css', 'version-readmes/1.1.md', 'ABOUT.md', 'img/placeholder.png']) {
    expect(paths, `/v1/${wanted} was requested`).toContain(`/v1/${wanted}`);
  }
});
