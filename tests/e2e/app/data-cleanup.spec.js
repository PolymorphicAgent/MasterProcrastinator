// Settings > Data > Stored files (v1.7.3, items 1 to 3; roadmap sections 4.5, 4.8 "Old orphans", D4): the files that wait for deferred deletion, and the look for
// the files that nothing uses. Real mode at `/`, no WebGL (`noWebGL`), the console guard with no allowance. Desktop only but SC1, which is `@smoke`.
//
// The rig is `tiles-tabs.spec.js`' one: a migrated profile (`hw.schema` '2' and this build's keys, so the first load makes no `pre2`) with a daily backup dated today
// that holds no file, and a clock installed at `T0`. What a step wrote is proved by `tests/helpers/snapshot.js` (every storage entry): no store write stands in
// the 5 s before the first snapshot (else `clock.runFor(6000)` and `storeIdle`: the `shadow`'s rewrite), and none is made between the two but the step's own.
// A look that writes also moves `mp.lockGen`.
//
// Playwright's WebKit cannot store a Blob in IndexedDB, and on a migrated profile its store is writable: SC1's WebKit branch seeds an unmigrated profile, where
// the failed `pre2` leaves the store read-only (`first-load`), and checks the section, the button's reason and nothing else (`untestable`).
//
// Mutations SC1 must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   cleanup.js' age check left out (the 47 h record is counted); `addedAt` not passed through by `seed.js` (the same); no holder read by `heldIds` (here a
//   file is often held twice, by the `shadow` copy too: each holder alone is core-cleanup's case); the waiting ids counted as unused; the look writing
//   another key; the Delete button enabled before the 24 h; the reason's sentence not in the row; the focus left on the hidden Find button.

import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { REAL_URL } from '../../helpers/urls.js';
import { readLocal } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { isolationDiff } from '../../helpers/isolation-diff.js';
import { readOnlyText } from '../../../src/ui/list-model.js';
import { backupWhen } from '../../../src/ui/data-model.js';
import { noWebGL, openData, plainItem, seedBackup, seedList, seedTiles, stampOf, storeIdle, untestable, waitBooted } from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const HOUR = 3_600_000;
/** Fri 2026-12-25 14:05, local: every page of a test runs on this clock (installed by `openRig`). */
const T0 = new Date(2026, 11, 25, 14, 5, 0).getTime();
const NO_BLOB = "Playwright's WebKit cannot store a Blob in IndexedDB: the pre2 fails and the store is read-only (first-load), so only the section and its reason are checked";
const INTRO = 'Unused files: files left behind by older versions, that no task, saved tile, default icon or backup uses.';

const migrated = () => ({ 'hw.schema': '2', 'mp.lastBackupBuild': stampOf().build, 'mp.lastBackupVersion': stampOf().version });
/** A file of `size` bytes in `seed()`'s form; `addedAt` only when given (classic's records have none). */
const file = (id, size, addedAt) => ({ id, name: `${id}.txt`, type: 'text/plain', text: 'x'.repeat(size), ...(addedAt === undefined ? {} : { addedAt }) });
const daily = () => ({ kind: 'daily', createdAt: new Date(2026, 11, 25, 8, 0, 0).getTime(), app: stampOf().version, tasks: [plainItem('t_old', 'Old')] });

const localOf = async (page, key) => (await readLocal(page, [key]))[key] ?? null;
const waitingLine = (dialog) => dialog.locator('[data-row="waiting"]');
const unusedLine = (dialog) => dialog.locator('[data-row="unused"]');
const findButton = (dialog) => dialog.getByRole('button', { name: 'Find unused files', exact: true });
const deleteButton = (dialog) => dialog.getByRole('button', { name: 'Delete unused files', exact: true });

/** `button` is disabled with `reason`: `aria-disabled`, the `title` and the accessible description, never the `disabled` attribute. */
async function expectDisabled(button, reason) {
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAttribute('title', reason);
  await expect(button).toHaveAccessibleDescription(reason);
  await expect(button).not.toHaveAttribute('disabled', /.*/);
}

/**
 * Seed `list` with the records `files`, the saved tiles and default icon (`tiles`, `seedTiles`' form), the extra `local` keys, the daily backup of the day that
 * holds no file and the backups `backups`, and open `/` at `T0` on an installed clock. Resolves `{ blobs }`. A profile with `migratedProfile: false` has not run
 * this build before, so its first load makes a `pre2` (WebKit's read-only branch).
 */
async function openRig(page, { list, files = [], tiles = null, local = {}, backups = [], migratedProfile = true } = {}) {
  await seedList(page, list, { local: { ...(migratedProfile ? migrated() : {}), ...local }, files });
  if (tiles !== null) await seedTiles(page, tiles);
  const { blobs } = await seedBackup(page, [daily(), ...backups]);
  await page.clock.install({ time: T0 });
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
  return { blobs };
}

test('SC1. the look finds what nothing uses, not what something holds or what waits, records it and writes nothing else @smoke', async ({ page, browserName }, testInfo) => {
  if (browserName === 'webkit') {
    untestable(testInfo, NO_BLOB);
    await openRig(page, { list: [plainItem('t_a', 'Alpha')], migratedProfile: false });
    const dialog = await openData(page, 'files');
    await expect(waitingLine(dialog)).toHaveText('Files waiting to be deleted: 0');
    await expectDisabled(findButton(dialog), readOnlyText('first-load'));
    await expect(unusedLine(dialog)).toHaveText(`${INTRO} ${readOnlyText('first-load')}`);
    await expect(deleteButton(dialog)).toBeHidden();
    return;
  }

  const { blobs } = await openRig(page, {
    list: [plainItem('t_a', 'Alpha', { iconId: 'f_task' })],
    files: [
      file('f_classic', 2048), // classic's: no `addedAt`
      file('f_old', 1024, T0 - 49 * HOUR),
      file('f_young', 700, T0 - 47 * HOUR), // the new app's, not yet 48 h old
      file('f_task', 10), file('f_tile', 10), file('f_default', 10), file('f_backup', 10), // one per holder
      file('f_waiting', 500),
    ],
    tiles: { icons: ['f_tile'], defaultIconId: 'f_default' },
    backups: [{ kind: 'preimport', createdAt: T0 - 24 * HOUR, app: stampOf().version, tasks: [plainItem('t_was', 'Was', { iconId: 'f_backup' })] }],
    local: { 'mp.pendingDeletes': [{ id: 'f_waiting', notBefore: T0 + 20 * HOUR }] },
  });
  expect(blobs, 'this engine stores a Blob').toBe(true);
  await page.clock.runFor(6000); // any write of the load that is still due (the `shadow`'s rewrite, 5 s after a write)
  await storeIdle(page);
  const before = await snapshot(page);

  const dialog = await openData(page, 'files');
  await expect(waitingLine(dialog)).toHaveText('Files waiting to be deleted: 1 (500 B). It goes after Dec 26, 2026, 10:05, unless something uses it again.');
  await expect(unusedLine(dialog)).toHaveText(INTRO);
  await expect(deleteButton(dialog)).toBeHidden();
  await findButton(dialog).click();

  await expect(page.locator('.toast').first()).toHaveText('Found 2 unused files (3 KB).');
  await expect(deleteButton(dialog)).toBeVisible();
  await expect(findButton(dialog)).toBeHidden();
  await expect(dialog.locator('h3#data-files')).toBeFocused(); // the pressed button went away
  const look = JSON.parse(await localOf(page, 'mp.cleanupCandidates'));
  expect({ ids: look.ids, bytes: look.bytes }).toEqual({ ids: ['f_classic', 'f_old'], bytes: 3072 });
  expect(look.scannedAt).toBeGreaterThanOrEqual(T0);
  expect(look.scannedAt).toBeLessThan(T0 + HOUR);
  const wait = `You can delete them after ${backupWhen(look.scannedAt + 24 * HOUR)}.`;
  await expect(unusedLine(dialog)).toHaveText(`Unused files: 2 (3 KB), found ${backupWhen(look.scannedAt)}. ${wait}`);
  await expectDisabled(deleteButton(dialog), wait);

  // a click on the disabled button asks nothing
  await deleteButton(dialog).click({ force: true });
  await expect(page.getByRole('dialog', { name: /^Delete \d+ unused files\?$/ })).toHaveCount(0);

  await storeIdle(page);
  expect(isolationDiff(before, await snapshot(page)), 'only the look was written').toEqual([
    'localStorage key added: mp.cleanupCandidates',
    'localStorage key changed: mp.lockGen',
  ]);
});
