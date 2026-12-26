// tests/unit/core-reminders-secrets.test.js (v1.8.2, item 1; roadmap §4.5, §4.12): the reminder keys stay where they are.
//
// Out: no export (classic's v1 at /v1/, the new app's v2, a backup's own export, the raw export) and no backup holds the device's token or
// topic, and nothing but a backup holds `mp.reminders`. In: a restore, an import (Merge or Replace) and their Undo leave both live keys byte
// for byte, whatever the backup or the file says about reminders, with reminders on, paused, turned off or never set up.
//
// The new app runs over the real adapters and fakes (tests/helpers/store-world.js); classic's export is classic's own `exportTasksFile`,
// cut from v1/js/app.js and run over classic's own store.js (tests/helpers/store-vm.js).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicFunctionSource } from '../helpers/classic-fn.js';
import { classicPath } from '../helpers/paths.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { finish, item, rawBackup, storeWorld } from '../helpers/store-world.js';
import { loadStore } from '../helpers/store-vm.js';
import { createIO } from '../../src/core/io.js';
import { createFirstLoad } from '../../src/core/migrate.js';
import { rawExportOf } from '../../src/core/store.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const APP = '1.3.0';
const BUILD = 'build-reminders';
const S = 'mp.reminders';
const D = 'mp.reminders.device';
const j = JSON.stringify;

/** The live device, the one of a hand-made backup and the one of a hostile file: each with its own recognisable secrets. */
const device = (tag) => ({ token: `${tag}-token-`.padEnd(43, 'x'), deviceId: `${tag === 'live' ? 'a' : tag === 'bak' ? 'b' : 'c'}`.repeat(16), topic: `${tag}-topic-`.padEnd(22, 'y') });
const LIVE = device('live');
const BAK = device('bak');
const FILE = device('file');
const SECRETS = [LIVE, BAK, FILE].flatMap((d) => [d.token, d.topic]);
const settings = (extra) => j({ enabled: true, paused: false, includeTitles: false, defaults: [60], allDayTime: '08:00', later: 1, ...extra });
const STATES = {
  on: { [S]: settings(), [D]: j(LIVE) },
  paused: { [S]: settings({ paused: true }), [D]: j(LIVE) },
  'turned off': { [S]: settings({ enabled: false }) },
  absent: {},
};
const BACKUP_REMINDERS = j({ enabled: true, paused: false, includeTitles: true });
const BACKUP_AT = NOW - 3 * 24 * 3600 * 1000;
const BID = `b_prerestore_${BACKUP_AT}`;
const LIST = [item('t_now', { title: 'now' })];
const backup = (extra = {}) => rawBackup('prerestore', BACKUP_AT, {
  keys: { 'hw.tasks': j([item('t_then', { title: 'then' })]), [S]: BACKUP_REMINDERS, 'mp.settings': j({ sort: 'title' }), ...extra },
});

const stores = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

/** A loaded tab with its io over a world of `local` and the raw backup records. */
async function boot(local, backups = []) {
  const w = storeWorld({ initial: { ...sealedLocal(LIST), ...local }, backups });
  const t = w.tab('A', { app: APP, build: BUILD });
  stores.push(t.store);
  const fl = createFirstLoad({ app: APP, build: BUILD });
  const io = createIO({ store: t.store, local: t.local, app: APP, build: BUILD });
  await finish(t.store.load({ backups: fl.backups, migrate: fl.migrate }), 400);
  await finish(t.store.idle(), 6000);
  return { w, io, store: t.store };
}

const liveKeys = (w) => [w.read(S), w.read(D)];
const textOf = async (result) => {
  assert.equal(result.status, 'ok', j(result));
  return result.blob.text();
};
/** No token, no topic, and no word of the two keys. */
function assertClean(text, why) {
  for (const secret of SECRETS) assert.equal(text.includes(secret), false, `${why}: holds ${secret}`);
  assert.equal(text.includes('mp.reminders'), false, `${why}: names mp.reminders`);
}
/** A backup's blob may hold `mp.reminders`, never the device, its token or its topic. */
async function assertBackupsClean(w, atLeast, but = []) {
  let seen = 0;
  for (const [id, rec] of w.records()) {
    if (!id.startsWith('b_') || but.includes(id)) continue;
    seen += 1;
    const text = await rec.blob.text();
    for (const secret of SECRETS) assert.equal(text.includes(secret), false, `${id} holds ${secret}`);
    assert.equal(text.includes(D), false, `${id} names the device key`);
  }
  assert.ok(seen >= atLeast, `${seen} backups looked at`);
}

describe('the reminder keys leave in no export and no backup', () => {
  test('the new app\'s export (v2), with and without files, and a backup\'s own export hold neither key', async () => {
    const { w, io } = await boot(STATES.on, [backup({ [D]: j(BAK) })]);
    for (const includeAttachments of [true, false]) {
      assertClean(await textOf(await finish(io.exportData({ includeAttachments, now: NOW }))), `export, files ${includeAttachments}`);
    }
    assertClean(await textOf(await finish(io.exportBackup(BID))), 'the export of a hand-made backup that holds the device');
    assert.deepEqual(liveKeys(w), [STATES.on[S], STATES.on[D]]);
  });

  test('the export of a backup whose list does not parse is the raw export, without the keys', async () => {
    const { io } = await boot(STATES.on, [rawBackup('prerestore', BACKUP_AT, { keys: { 'hw.tasks': '{', [S]: BACKUP_REMINDERS, [D]: j(BAK) } })]);
    const result = await finish(io.exportBackup(BID));
    assert.equal(result.raw, true, j(result));
    assertClean(await textOf(result), 'a raw export of a backup');
  });

  test('a backup holds mp.reminders and never the device, after a load, an import and a restore', async () => {
    const { w, io } = await boot(STATES.on, [backup()]);
    const p = await finish(io.previewRestore(BID));
    assert.equal((await finish(io.applyRestore(p.plan, { themes: true, tiles: true, settings: true }), 400)).status, 'written');
    const imported = await finish(io.previewImport(j({ version: 1, exportedAt: '2026-12-01T00:00:00.000Z', tasks: [item('t_imp')] })));
    assert.equal((await finish(io.applyImport(imported.plan, { mode: 'merge' }), 400)).status, 'written');
    await assertBackupsClean(w, 2, [BID]);
    const made = w.records().filter(([id]) => id.startsWith('b_') && id !== BID);
    const texts = await Promise.all(made.map(([, rec]) => rec.blob.text()));
    assert.ok(texts.some((t) => Object.hasOwn(JSON.parse(t).keys, S)), 'the settings are backed up');
  });

  test('the raw export of a corrupt list, with the keys corrupt too, holds neither', () => {
    for (const reminders of [settings(), '{', '[1]']) {
      const store = { 'hw.tasks': '{', [S]: reminders, [D]: j(LIVE), 'mp.settings': '{' };
      const raw = rawExportOf((k) => store[k] ?? null, NOW);
      assert.deepEqual(Object.keys(JSON.parse(raw.text).keys).sort(), ['hw.tasks', 'mp.settings']);
      assertClean(raw.text, `raw export, ${reminders}`);
    }
    assert.equal(rawExportOf((k) => ({ 'hw.tasks': '[]', [S]: '{', [D]: '{' })[k] ?? null, NOW), null);
  });

  test('classic\'s export at /v1/ (v1) holds neither', async () => {
    const tasks = [{ ...item('t_1'), attachments: [] }];
    let saved = null;
    const s = loadStore({
      local: { ...STATES.on, 'hw.tasks': j(tasks), 'hw.tasksSeal': sealOf(j(tasks)) },
      state: { tasks },
      globals: {
        URL: { createObjectURL: (blob) => { saved = blob; return 'blob:x'; }, revokeObjectURL() {} },
        document: { createElement: () => ({ click() {} }) },
      },
    });
    const app = classicPath('js', 'app.js');
    s.run('var filesOfTask = () => [];'); // no item of this list holds a file
    s.run(`async ${classicFunctionSource(app, 'buildExportTasks')}`);
    s.run(`async ${classicFunctionSource(app, 'exportTasksFile')}`);
    assert.ok(fs.readFileSync(app, 'utf8').includes('version: 1, exportedAt'), 'classic still writes v1');
    await s.run('exportTasksFile()');
    const text = await saved.text();
    assert.deepEqual(Object.keys(JSON.parse(text)), ['version', 'exportedAt', 'tasks']);
    assertClean(text, 'classic\'s export');
  });
});

describe('a restore, an import and their Undo leave the live keys byte for byte', () => {
  const restores = { 'a backup with the settings': {}, 'a hand-made backup with the device too': { [D]: j(BAK) } };
  const file = (format) => j({
    ...(format === 2 ? { format: 'master-procrastinator', version: 2, app: APP } : { version: 1 }),
    exportedAt: '2026-12-01T00:00:00.000Z',
    tasks: [item('t_imp', { title: 'imported' })],
    [S]: JSON.parse(BACKUP_REMINDERS),
    [D]: FILE,
    reminders: JSON.parse(BACKUP_REMINDERS),
    settings: { sort: 'title', reminders: { ...JSON.parse(BACKUP_REMINDERS), device: FILE }, [S]: JSON.parse(BACKUP_REMINDERS), [D]: FILE },
  });

  /** No stored key holds a secret of the backup or the file, and the live keys are as before. */
  function assertLive(w, before, why) {
    assert.deepEqual(liveKeys(w), before, why);
    for (const [key, value] of w.origin.map) {
      for (const d of [BAK, FILE]) assert.equal(value.includes(d.token) || value.includes(d.topic), false, `${why}: ${key} holds a foreign secret`);
    }
  }

  for (const [state, local] of Object.entries(STATES)) {
    for (const [name, extra] of Object.entries(restores)) {
      test(`restore of ${name}, reminders ${state}`, async () => {
        const { w, io } = await boot(local, [backup(extra)]);
        const before = [local[S] ?? null, local[D] ?? null];
        const p = await finish(io.previewRestore(BID));
        assert.equal(p.status, 'ok', j(p));
        const r = await finish(io.applyRestore(p.plan, { themes: true, tiles: true, settings: true }), 400);
        assert.equal(r.status, 'written', j(r));
        assertLive(w, before, 'after the restore');
        assert.equal((await finish(io.undo(r.undo), 400)).status, 'written');
        assertLive(w, before, 'after its Undo');
      });
    }
    for (const mode of ['merge', 'replace']) {
      for (const format of [1, 2]) {
        test(`import (${mode}, v${format}) of a file that holds both keys and settings.reminders, reminders ${state}`, async () => {
          const { w, io } = await boot(local);
          const before = [local[S] ?? null, local[D] ?? null];
          const p = await finish(io.previewImport(file(format)));
          assert.equal(p.status, 'ok', j(p));
          const r = await finish(io.applyImport(p.plan, { mode, tiles: true, themes: true, settings: true }), 400);
          assert.equal(r.status, 'written', j(r));
          assertLive(w, before, 'after the import');
          assert.equal((await finish(io.undo(r.undo), 400)).status, 'written');
          assertLive(w, before, 'after its Undo');
        });
      }
    }
  }
});
