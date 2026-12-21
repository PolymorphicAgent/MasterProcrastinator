// tests/unit/core-migrate.test.js (v1.2.4, part 3, brief items 12 to 17): `src/core/migrate.js`, the first-load steps, through the store's
// `load({ backups, migrate })` hooks over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every
// timer. Where a case needs the hooks in a test-held lock (a direct call), it takes `withTasksLock` itself, as the store would hand it over.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): a `pre2` taken while `hw.schema` is
// `'2'` and no `b_pre2` exists ("already migrated by S alone"); the rollback compare reversed; a `daily` taken beside a `pre2` (the switch-over
// count); `hw.schema` written by the `migrate` hook when no `b_pre2` exists and the profile isn't empty (`load({ migrate })` alone); B and V
// written after a failed `prerelease`; a `pre2` taken when the id listing failed (the open-store listing case); `isEmptyProfile` counting the
// first-load keys (the empty-profile case ends read-only); the listing gate checked before the empty profile (the empty `onOpen` `never`
// case); the `migrate` hook listing again despite the hold's record; the `migrate` hook writing over a newer S; `dailyDue` counting a future
// `pre2`; `dailyTick` with `run`'s deadline wait (the 25 s tick); `dailyTick` noting a `run` failure (the `'stale'` stub); fix loop 1: `fl.daily` without its first `hw.schema` read (the newer case) or
// without `stage: 'schema'` on a throwing read, `dailyStep` without the empty-profile skip, the prerelease step without its empty branch.
// Fix loop 1 (C4-1): each `isHeld` of migrate.js after an await set to false, one at a time (lines 193, 205, 222, 227, 267, 322, 346, 370, 385, 451, 474 at
// the time): each fails the dead-token describe at the end of this file.
// Fix loop 1 (C4-2): the roll-off's `missing` result going to the next candidate (`continue` made `break`), `emptyNow`'s catch returning true, and the
// `migrate` hook's record 'existing' shortcut removed each fail their case in the last describe.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { FILES_DB, LOCK_GEN_KEY, PREVIEW_DB, createLocalAdapter, withTasksLock } from '../../src/core/adapters.js';
import {
  FIRST_LOAD_KEYS, FIRST_LOAD_KINDS, NOT_COUNTED_KEYS, ROLL_OFF_KINDS, SCHEMA, backupCause, createFirstLoad, dailyDue, dailyTick, isEmptyProfile, isRollback,
  readRollOff,
} from '../../src/core/migrate.js';
import { BUSY_AFTER_MS, LOCK_WAIT_MS } from '../../src/core/store.js';

// local noon: the same local day whatever the machine's time zone, so a backup an hour old is "today"
const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const stores = [];
const holds = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  for (const release of holds.splice(0)) release();
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

const fixtureLocal = (name) => {
  const fx = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', name), 'utf8'));
  return Object.fromEntries(Object.entries(fx.local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
};
const listOf = (...items) => JSON.stringify(items);
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }));
const LEGACY = () => fixtureLocal('v1-classic-legacy-inline.json');
const MIGRATED = (extra = {}) => ({
  ...sealedLocal(L0), noFirstVisit: 'true', 'hw.schema': '2', 'mp.lastBackupBuild': 'build-1', 'mp.lastBackupVersion': '1.3.0', ...extra,
});
const PRE2 = () => rawBackup('pre2', NOW - 40 * DAY);
const quota = { kind: 'error', name: 'QuotaExceededError' };
const putOf = (prefix) => ({ op, key }) => op === 'put' && typeof key === 'string' && key.startsWith(prefix);

/** A tab with its own `createFirstLoad` (app and build the store's own), closed after the test. */
function boot(w, label = 'A', { app = '1.3.0', build = 'build-1', ...opts } = {}) {
  const t = w.tab(label, { app, build, ...opts });
  stores.push(t.store);
  const fl = createFirstLoad({ app, build });
  const hooks = { backups: fl.backups, migrate: fl.migrate };
  return {
    ...t,
    fl,
    hooks,
    async load(advanceMs = 400) {
      const st = await finish(t.store.load(hooks), advanceMs);
      await t.store.idle();
      return st;
    },
  };
}

/** The hooks in a lock this test takes itself: `fn(held, env)` with the store's own env. */
function inLock(a, fn) {
  return withTasksLock((held) => fn(held, { local: a.local, files: a.store.fileStore() }), { mode: 'real', local: a.local });
}

function holdLock() {
  let release;
  const gate = new Promise((r) => { release = r; });
  const held = withTasksLock(() => gate);
  holds.push(release);
  return { release, held };
}

const kindKeys = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const firstLoadKeys = (w) => w.backupKeys().filter((k) => /^b_(pre2|prerelease|daily)_/.test(k));
const noticeIds = (st) => st.notices.map((n) => n.id);
const noticeOf = (st, id) => st.notices.find((n) => n.id === id);
const sealedWrite = (w, raw) => {
  w.origin.write('hw.tasksSeal', sealOf(raw));
  w.origin.write('hw.tasks', raw);
};
const writes = (w) => w.origin.log.filter((e) => e.tab !== null);
const putsIn = (w) => w.fake.log.filter((e) => Array.isArray(e.ops) ? e.ops.includes('put') : e.ops === 'put');

describe('the pure rules (items 15, 16)', () => {
  test('the constants and FIRST_LOAD_KEYS are written out', () => {
    assert.equal(SCHEMA, '2');
    assert.deepEqual([...FIRST_LOAD_KINDS], ['pre2', 'prerelease', 'daily']);
    assert.deepEqual([...ROLL_OFF_KINDS], ['prerelease', 'daily']);
    assert.deepEqual([...FIRST_LOAD_KEYS], ['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lastRollOff']);
    for (const c of [FIRST_LOAD_KINDS, ROLL_OFF_KINDS, FIRST_LOAD_KEYS]) assert.ok(Object.isFrozen(c));
  });

  test('isRollback: lower than mp.lastBackupVersion, never for a V that is not a version', () => {
    assert.equal(isRollback('1.7.2', '1.8.3'), true);
    assert.equal(isRollback('1.8.3', '1.8.3'), false, 'an equal version is not a rollback');
    assert.equal(isRollback('1.8.4', '1.8.3'), false);
    assert.equal(isRollback('2.0.0-rc.2', '2.0.0'), true, 'a prerelease identifier counts');
    assert.equal(isRollback('2.0.0', '2.0.0-rc.1'), false);
    assert.equal(isRollback('1.0.0', '1.0.0+build7'), false, 'build metadata is ignored');
    for (const v of [null, '', 'garbage', 5, undefined]) assert.equal(isRollback('1.0.0', v), false);
    assert.throws(() => isRollback('nope', '1.0.0'), (e) => e instanceof TypeError && /^isRollback: /.test(e.message));
  });

  test('dailyDue: a first-load backup of today, or a daily dated ahead, is "not due"', () => {
    const now = NOW;
    assert.equal(dailyDue([], now), true);
    assert.equal(dailyDue([{ kind: 'pre2', createdAt: now - HOUR }], now), false, 'a pre2 today');
    assert.equal(dailyDue([{ kind: 'prerelease', createdAt: now - HOUR }], now), false, 'a prerelease today');
    assert.equal(dailyDue([{ kind: 'daily', createdAt: now - HOUR }], now), false, 'a daily today');
    assert.equal(dailyDue([{ kind: 'daily', createdAt: now + HOUR }], now), false, 'a daily dated an hour ahead of now');
    assert.equal(dailyDue([{ kind: 'pre2', createdAt: now + 365 * DAY }], now), true, 'a pre2 dated next year leaves the daily due');
    assert.equal(dailyDue([{ kind: 'prerelease', createdAt: now + 365 * DAY }], now), true, 'a prerelease dated next year too');
    assert.equal(dailyDue([{ kind: 'daily', createdAt: now - DAY }, { kind: 'foreign', createdAt: now }, { kind: 'shadow', createdAt: now }], now), true,
      'yesterday, and the kinds that are not first-load kinds, do not count');
    assert.throws(() => dailyDue('x', now), TypeError);
    assert.throws(() => dailyDue([], NaN), TypeError);
  });

  test('readRollOff gives { build, date } for an object with a string build, else null', () => {
    assert.deepEqual(readRollOff('{"build":"b1","date":5}'), { build: 'b1', date: 5 });
    for (const raw of [null, '', 'x', '[]', '5', '{"build":5}', '{}', '"s"', undefined, 7]) assert.equal(readRollOff(raw), null);
  });

  test('backupCause: full, timeout and unavailable by the result, a protect failure by its error', () => {
    assert.equal(backupCause({ status: 'failed', cause: 'full' }), 'full');
    assert.equal(backupCause({ status: 'failed', cause: 'protect', error: { name: 'QuotaExceededError' } }), 'full');
    assert.equal(backupCause({ status: 'failed', cause: 'protect', error: { name: 'Other' } }), 'unavailable');
    assert.equal(backupCause({ status: 'failed', cause: 'protect' }), 'unavailable');
    assert.equal(backupCause({ status: 'failed', cause: 'timeout', cleanup: Promise.resolve() }), 'timeout');
    for (const cause of ['unavailable', 'lock', 'unreadable', 'other']) assert.equal(backupCause({ status: 'failed', cause }), 'unavailable');
    assert.equal(backupCause({ error: { name: 'QuotaExceededError' } }), 'full', 'a listing that rejected: by its error name');
    assert.equal(backupCause({ error: { name: 'TimeoutError' } }), 'timeout');
    assert.equal(backupCause({ error: new Error('x') }), 'unavailable');
    assert.throws(() => backupCause(null), TypeError);
  });

  test('isEmptyProfile: no backed-up key but the first-load keys; mp.lockGen, the file-lifetime keys and unknown names do not count', () => {
    assert.equal(isEmptyProfile([]), true);
    assert.equal(isEmptyProfile(['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lastRollOff']), true);
    assert.equal(isEmptyProfile(['mp.lockGen', 'mp.protectedFiles', 'mp.pendingDeletes', 'mp.reminders.device', 'other']), true);
    assert.equal(isEmptyProfile(['hw.schema', 'noFirstVisit']), false);
    assert.equal(isEmptyProfile(['lastLoadedVersion']), false);
    assert.equal(isEmptyProfile(['hw.tasks']), false);
    assert.equal(isEmptyProfile(['mp.settings']), false);
    assert.equal(isEmptyProfile(['mp.futureKey']), false);
    assert.throws(() => isEmptyProfile('hw.tasks'), (e) => e instanceof TypeError && /^isEmptyProfile: /.test(e.message));
  });

  test('isEmptyProfile (v1.3.3, D31): the seen keys alone, and with the first-load keys, leave a profile empty; any other key still counts', () => {
    assert.equal(isEmptyProfile(['mp.welcomed']), true);
    assert.equal(isEmptyProfile(['mp.lastSeenVersion']), true);
    assert.equal(isEmptyProfile(['mp.welcomed', 'mp.lastSeenVersion']), true);
    assert.equal(isEmptyProfile(['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lastRollOff', 'mp.welcomed', 'mp.lastSeenVersion']), true);
    for (const other of ['hw.tasks', 'noFirstVisit', 'lastLoadedVersion', 'mp.settings', 'mp.tiles', 'hw.sort', 'mp.futureKey']) {
      assert.equal(isEmptyProfile(['mp.welcomed', 'mp.lastSeenVersion', other]), false, other);
      assert.equal(isEmptyProfile([other, 'mp.lastSeenVersion']), false, other);
    }
    assert.deepEqual([...NOT_COUNTED_KEYS], [...FIRST_LOAD_KEYS, 'mp.welcomed', 'mp.lastSeenVersion']);
    assert.equal(Object.isFrozen(NOT_COUNTED_KEYS), true);
    assert.deepEqual([...FIRST_LOAD_KEYS], ['hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lastRollOff'], 'FIRST_LOAD_KEYS is unchanged (the one-writer rule)');
  });

  test('createFirstLoad: argument checks, and a frozen result with the four members', () => {
    for (const bad of [undefined, null, {}, { app: '1.0.0' }, { app: 'nope', build: 'b' }, { app: '1.0.0', build: '' }, { app: '1.0.0', build: 5 }, { app: 5, build: 'b' }]) {
      assert.throws(() => createFirstLoad(bad), (e) => e instanceof TypeError && /^createFirstLoad: /.test(e.message));
    }
    const fl = createFirstLoad({ app: '1.0.0', build: 'b' });
    assert.ok(Object.isFrozen(fl));
    assert.deepEqual(Object.keys(fl).sort(), ['backups', 'daily', 'lastRun', 'migrate']);
    assert.deepEqual({ ...fl.lastRun() }, { backups: null, migrate: null });
    assert.ok(Object.isFrozen(fl.lastRun()));
  });
});

describe('the switch-over load (§7 test 9)', () => {
  test('one pre2 and the load\'s shadow, hw.schema and the two build keys; a second load of the build takes none; a new build takes one prerelease', async () => {
    const initial = LEGACY();
    const w = storeWorld({ initial });
    const a = boot(w, 'A', { app: '1.3.0', build: 'build-1' });
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-1');
    assert.equal(w.read('mp.lastBackupVersion'), '1.3.0');
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(kindKeys(w, 'prerelease').length, 0);
    assert.equal(kindKeys(w, 'daily').length, 0);
    assert.equal(kindKeys(w, 'shadow').length, 1, 'the load\'s own shadow is taken as on every load');
    assert.equal(w.backupKeys().length, 2);
    assert.match(kindKeys(w, 'pre2')[0], /^b_pre2_\d+$/);
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'written', prerelease: 'covered', daily: 'not-due', rollOff: null });
    assert.equal(a.fl.lastRun().migrate, 'written');
    // the blob holds the keys as seeded, byte for byte: the seal was written after the backup
    const keys = await w.blobKeys(kindKeys(w, 'pre2')[0]);
    assert.deepEqual(keys, initial);
    assert.equal(Object.hasOwn(keys, 'hw.tasksSeal'), false);
    assert.notEqual(w.read(LOCK_GEN_KEY), null, 'a hold that wrote ends with mp.lockGen');
    await a.store.close();

    const b = boot(w, 'B', { app: '1.3.0', build: 'build-1' });
    await b.load();
    assert.deepEqual({ ...b.fl.lastRun().backups }, { pre2: 'already', prerelease: 'current', daily: 'not-due', rollOff: null });
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(firstLoadKeys(w).length, 1, 'no first-load backup beside the pre2');
    assert.equal(w.writesOf('hw.schema').length, 1);
    await b.store.close();

    const c = boot(w, 'C', { app: '1.3.1', build: 'build-2' });
    await c.load();
    assert.equal(c.fl.lastRun().backups.prerelease, 'written');
    assert.equal(kindKeys(w, 'prerelease').length, 1);
    assert.equal(w.read('mp.lastBackupBuild'), 'build-2');
    assert.equal(w.read('mp.lastBackupVersion'), '1.3.1');
    assert.equal(kindKeys(w, 'daily').length, 0, 'a daily is not taken beside a first-load backup of the day');
  });
});

describe('a new build (§7 tests 3 and 4)', () => {
  test('a fake next version: the prerelease holds the list without a seal, and B is still build-1 in it', async () => {
    const initial = { 'hw.tasks': L0, noFirstVisit: 'true', 'hw.schema': '2', 'mp.lastBackupBuild': 'build-1', 'mp.lastBackupVersion': '1.3.0' };
    const w = storeWorld({ initial, backups: [PRE2()] });
    const a = boot(w, 'A', { app: '1.3.1', build: 'build-2' });
    await a.load();
    const keys = kindKeys(w, 'prerelease');
    assert.equal(keys.length, 1);
    assert.deepEqual(await w.blobKeys(keys[0]), initial, 'the state before any write: no seal, B build-1');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-2');
    assert.equal(w.read('mp.lastBackupVersion'), '1.3.1');
    assert.equal(kindKeys(w, 'pre2').length, 1, 'the existing pre2 stays and no second one is taken');
    assert.equal(a.fl.lastRun().backups.pre2, 'already');
  });

  test('already migrated by S alone: no pre2 while hw.schema is 2 and no b_pre2 exists, one prerelease for a new build, none for the same', async () => {
    const w = storeWorld({ initial: MIGRATED() });
    const a = boot(w, 'A', { build: 'build-2' });
    await a.load();
    assert.equal(kindKeys(w, 'pre2').length, 0);
    assert.equal(kindKeys(w, 'prerelease').length, 1);
    assert.equal(a.fl.lastRun().backups.pre2, 'already');
    await a.store.close();
    const b = boot(w, 'B', { build: 'build-2' });
    await b.load();
    assert.equal(kindKeys(w, 'prerelease').length, 1);
    assert.equal(kindKeys(w, 'pre2').length, 0);
  });

  test('§7 test 4: loads of 1.8.3, 1.7.2 (rollback), 1.8.4 and 1.8.5, a day apart; two builds of one version; rc and release; V absent or garbage', async () => {
    const w = storeWorld({ initial: MIGRATED({ 'mp.lastBackupBuild': 'build-0', 'mp.lastBackupVersion': '1.0.0' }), backups: [PRE2()] });
    const seen = [];
    let n = 0;
    const loadAs = async (app, build) => {
      const a = boot(w, `T${n++}`, { app, build });
      await a.load();
      const run = a.fl.lastRun().backups.prerelease;
      seen.push([app, build, run, w.read('mp.lastBackupBuild'), w.read('mp.lastBackupVersion')]);
      await a.store.close();
      mock.timers.tick(DAY);
      return run;
    };
    assert.equal(await loadAs('1.8.3', 'a'), 'written');
    const first = kindKeys(w, 'prerelease')[0];
    assert.equal(await loadAs('1.7.2', 'b'), 'rollback');
    assert.deepEqual(seen.at(-1), ['1.7.2', 'b', 'rollback', 'a', '1.8.3'], 'B and V unchanged by a rollback');
    assert.equal(kindKeys(w, 'prerelease').length, 1, 'no prerelease on a rollback');
    assert.equal(await loadAs('1.8.4', 'c'), 'written');
    assert.equal(await loadAs('1.8.5', 'd'), 'written');
    assert.ok(kindKeys(w, 'prerelease').includes(first), 'the prerelease taken by the 1.8.3 load still exists after the 1.8.5 load');
    assert.equal(kindKeys(w, 'prerelease').length, 3);
    assert.equal(await loadAs('1.8.5', 'e'), 'written', 'a second build of one version takes one');
    assert.equal(await loadAs('1.8.5', 'e'), 'current');
    assert.equal(await loadAs('2.0.0-rc.1', 'f'), 'written');
    assert.equal(await loadAs('2.0.0', 'g'), 'written');
    assert.equal(await loadAs('2.0.0-rc.2', 'h'), 'rollback');
    w.origin.write('mp.lastBackupVersion', null);
    assert.equal(await loadAs('2.0.0', 'i'), 'written', 'V absent is never a rollback');
    w.origin.write('mp.lastBackupVersion', 'garbage');
    assert.equal(await loadAs('1.0.0', 'j'), 'written', 'V that is not a version is never a rollback, and the backup replaces it');
    assert.equal(w.read('mp.lastBackupVersion'), '1.0.0');
  });
});

describe('restoring the pre2 (§7 test 5)', () => {
  test('the blob\'s list written back and hw.schema left alone: no second pre2; hw.schema removed too: no pre2, and migrate writes it again', async () => {
    const w = storeWorld({ initial: LEGACY() });
    const a = boot(w, 'A');
    await a.load();
    const [pre2] = kindKeys(w, 'pre2');
    const keys = await w.blobKeys(pre2);
    await a.store.close();
    sealedWrite(w, keys['hw.tasks']);
    const b = boot(w, 'B');
    await b.load();
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(b.fl.lastRun().backups.pre2, 'already');
    await b.store.close();

    w.origin.write('hw.schema', null);
    sealedWrite(w, keys['hw.tasks']);
    const c = boot(w, 'C');
    await c.load();
    assert.equal(kindKeys(w, 'pre2').length, 1, 'no pre2');
    assert.equal(c.fl.lastRun().backups.pre2, 'existing');
    assert.equal(c.fl.lastRun().migrate, 'written');
    assert.equal(w.read('hw.schema'), '2');
  });
});

describe('a failing backup (§7 test 6, test 9 second half, test 8)', () => {
  test('a quota fault on b_prerelease_ puts with no roll-off candidate: ready and writable, notice full, B unchanged; the next load tries again', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? quota : undefined);
    const a = boot(w, 'A', { build: 'build-2' });
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.deepEqual({ ...noticeOf(st, 'backup-failed:prerelease') }, { id: 'backup-failed:prerelease', kind: 'prerelease', cause: 'full' });
    assert.equal(w.read('mp.lastBackupBuild'), 'build-1');
    assert.equal(w.read('mp.lastRollOff'), null, 'no candidate: no record');
    assert.equal(a.fl.lastRun().backups.prerelease, 'failed');
    const r = await finish(a.store.updateItem('t_a', { title: 'edited' }));
    assert.equal(r.status, 'written');
    await a.store.close();
    w.fake.onRequest = null;
    const b = boot(w, 'B', { build: 'build-2' });
    await b.load();
    assert.equal(b.fl.lastRun().backups.prerelease, 'written');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-2');
  });

  test('a quota fault on b_pre2_ puts: read-only first-load, hw.schema, B and V absent, no roll-off', async () => {
    const dailies = [rawBackup('daily', NOW - 3 * DAY), rawBackup('daily', NOW - 2 * DAY)];
    const w = storeWorld({ initial: LEGACY(), backups: dailies });
    w.fake.onRequest = (r) => (putOf('b_pre2_')(r) ? quota : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.phase, 'read-only');
    assert.equal(st.readOnly, 'first-load');
    assert.equal(w.read('hw.schema'), null);
    assert.equal(w.read('mp.lastBackupBuild'), null);
    assert.equal(w.read('mp.lastBackupVersion'), null);
    assert.equal(w.read('mp.lastRollOff'), null);
    assert.equal(kindKeys(w, 'daily').length, 2, 'every seeded daily survives');
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'failed', prerelease: 'skipped', daily: 'skipped', rollOff: null });
  });

  test('the read-only notice lists the backups newest first, a delete works in that state, and a store with the fault cleared takes its pre2', async () => {
    const daily = rawBackup('daily', NOW - 3 * DAY);
    const foreign = rawBackup('foreign', NOW - 5 * DAY);
    const w = storeWorld({ initial: LEGACY(), backups: [daily, foreign] });
    w.fake.onRequest = (r) => (putOf('b_pre2_')(r) ? quota : undefined);
    const a = boot(w);
    const st = await a.load();
    const notice = noticeOf(st, 'read-only');
    assert.equal(notice.why, 'first-load');
    assert.deepEqual(notice.notice, {
      kind: 'pre2', cause: 'full', complete: true,
      backups: [{ id: daily.id, kind: 'daily', createdAt: daily.createdAt }, { id: foreign.id, kind: 'foreign', createdAt: foreign.createdAt }],
    });
    assert.deepEqual(Object.keys(notice.notice.backups[0]), ['id', 'kind', 'createdAt'], 'ids, kinds and times only');
    const del = await finish(a.store.deleteBackup(daily.id));
    assert.equal(del.status, 'deleted');
    assert.deepEqual(w.backupKeys(), [foreign.id]);
    await a.store.close();
    w.fake.onRequest = null;
    const b = boot(w, 'B');
    const st2 = await b.load();
    assert.equal(st2.phase, 'ready');
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(w.read('hw.schema'), '2');
  });

  test('a b_pre2_ put that commits after its deadline: the clean-up delete comes before a second store, which takes its own pre2', async () => {
    const w = storeWorld({ initial: LEGACY() });
    let late = true; // only the first store's put is late
    w.fake.onRequest = (r) => {
      if (!late || !putOf('b_pre2_')(r)) return undefined;
      late = false;
      return { kind: 'committing', afterMs: 12000 };
    };
    const a = boot(w, 'A');
    const b = boot(w, 'B');
    const pa = finish(a.store.load(a.hooks), 11000);
    await settle(100);
    const pb = finish(b.store.load(b.hooks), 25000);
    const stA = await pa;
    assert.equal(stA.phase, 'read-only');
    assert.equal(stA.readOnly, 'first-load');
    assert.equal(noticeOf(stA, 'read-only').notice.cause, 'timeout');
    const stB = await pb;
    await a.store.idle();
    await b.store.idle();
    assert.equal(stB.phase, 'ready');
    assert.equal(w.read('hw.schema'), '2', 'the second store set it after its own pre2');
    assert.equal(kindKeys(w, 'pre2').length, 1, 'exactly one b_pre2 remains: the late record was deleted');
    // the clean-up delete's transaction was created before any transaction of the second store that touched b_
    const log = w.fake.log;
    const deleteAt = log.findIndex((e) => e.ops?.includes('delete') && e.keys?.some((k) => typeof k === 'string' && k.startsWith('b_pre2_')));
    assert.ok(deleteAt !== -1, 'a clean-up delete ran');
    const secondPut = log.findIndex((e, i) => i > deleteAt && e.ops?.includes('put') && e.keys?.some((k) => typeof k === 'string' && k.startsWith('b_pre2_')));
    assert.ok(secondPut > deleteAt, 'the second store\'s pre2 put came after the clean-up');
  });

  test('a b_prerelease_ put that never settles: ready after 10 s, cause timeout, nothing deleted, no roll-off record', async () => {
    const dailies = [rawBackup('daily', NOW - 3 * DAY)];
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2(), ...dailies] });
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? { kind: 'never' } : undefined);
    const a = boot(w, 'A', { build: 'build-2' });
    const st = await a.load(11000);
    assert.equal(st.phase, 'ready');
    assert.equal(noticeOf(st, 'backup-failed:prerelease').cause, 'timeout');
    assert.ok(kindKeys(w, 'daily').includes(dailies[0].id), 'no backup was deleted');
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(w.read('mp.lastRollOff'), null);
    assert.equal(w.read('mp.lastBackupBuild'), 'build-1');
  });

  test('under committing past the deadline the late prerelease record is gone once the clean-up ran', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? { kind: 'committing', afterMs: 12000 } : undefined);
    const a = boot(w, 'A', { build: 'build-2' });
    const st = await a.load(13000); // the put's transaction commits at 12 s; the daily step's listing waits for it
    assert.equal(noticeOf(st, 'backup-failed:prerelease').cause, 'timeout');
    await settle(15000);
    assert.equal(kindKeys(w, 'prerelease').length, 0, 'the late record was deleted by the clean-up');
  });

  test('files unavailable on a first load: read-only first-load (unavailable, listing incomplete), hw.schema absent; with S 2: ready, prerelease unavailable, no daily failure', async () => {
    const w = storeWorld({ initial: LEGACY() });
    w.fake.onOpen = () => ({ kind: 'never' });
    const a = boot(w, 'A', { openTimeoutMs: 5000 });
    const st = await a.load(6000);
    assert.equal(st.phase, 'read-only');
    assert.equal(st.files, 'unavailable');
    assert.deepEqual({ ...noticeOf(st, 'read-only').notice }, { kind: 'pre2', cause: 'unavailable', complete: false, backups: [] });
    assert.equal(w.read('hw.schema'), null);
    await a.store.close();

    const w2 = storeWorld({ initial: { ...LEGACY(), 'hw.schema': '2' } });
    w2.fake.onOpen = () => ({ kind: 'never' });
    const b = boot(w2, 'B', { openTimeoutMs: 5000 });
    const st2 = await b.load(6000);
    assert.equal(st2.phase, 'ready');
    assert.deepEqual({ ...noticeOf(st2, 'backup-failed:prerelease') }, { id: 'backup-failed:prerelease', kind: 'prerelease', cause: 'unavailable' });
    assert.equal(noticeOf(st2, 'backup-failed:daily'), undefined);
    assert.equal(b.fl.lastRun().backups.daily, 'unknown');
  });

  test('the id listing fails with the file store open: no pre2 is taken, the store is read-only with an incomplete listing', async () => {
    const w = storeWorld({ initial: LEGACY() });
    let listings = 0;
    w.fake.onRequest = ({ store, op }) => (op === 'getAllKeys' && store === 'files' && listings++ === 0 ? { kind: 'error', name: 'UnknownError' } : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.phase, 'read-only');
    assert.equal(st.readOnly, 'first-load');
    assert.deepEqual({ ...noticeOf(st, 'read-only').notice }, { kind: 'pre2', cause: 'unavailable', complete: false, backups: [] });
    assert.equal(putsIn(w).filter((e) => e.keys?.some((k) => typeof k === 'string' && k.startsWith('b_pre2_'))).length, 0, 'no b_pre2_ put was attempted');
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(w.read('hw.schema'), null);
    assert.equal(a.fl.lastRun().backups.pre2, 'failed');
  });
});

describe('an empty profile (item 12 step 3, item 16)', () => {
  test('a brand-new profile: no pre2, B, V and hw.schema written, the store ready and writable, a second load takes no backup', async () => {
    const w = storeWorld({ initial: fixtureLocal('v1-classic-first-visit.json') });
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.deepEqual(w.backupKeys().filter((k) => !k.startsWith('b_shadow_')), []);
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-1');
    assert.equal(w.read('mp.lastBackupVersion'), '1.3.0');
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'empty', prerelease: 'covered', daily: 'skipped', rollOff: null });
    assert.equal(a.fl.lastRun().migrate, 'written');
    const added = await finish(a.store.addItem({ title: 'first' }));
    assert.equal(added.status, 'written');
    await a.store.close();
    const b = boot(w, 'B');
    await b.load();
    assert.equal(kindKeys(w, 'pre2').length, 0);
    assert.equal(b.fl.lastRun().backups.pre2, 'already');
  });

  test('a brand-new profile whose IndexedDB can\'t open: ready, hw.schema set, B and V written, the files notice, no b_ record', async () => {
    const w = storeWorld({ initial: {} });
    w.fake.onOpen = () => ({ kind: 'never' });
    const a = boot(w, 'A', { openTimeoutMs: 5000 });
    const st = await a.load(6000);
    assert.equal(st.phase, 'ready');
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-1');
    assert.equal(w.read('mp.lastBackupVersion'), '1.3.0');
    assert.ok(noticeIds(st).includes('files'));
    assert.deepEqual(w.backupKeys(), []);
  });

  test('a profile holding only first-load keys is empty; one holding noFirstVisit is not (through the store)', async () => {
    const onlyFirstLoad = storeWorld({ initial: { 'hw.schema': '', 'mp.lastBackupBuild': 'old', 'mp.lastRollOff': '{"build":"x","date":1}' } });
    const a = boot(onlyFirstLoad);
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.equal(a.fl.lastRun().backups.pre2, 'empty');
    assert.equal(onlyFirstLoad.read('hw.schema'), '2');
    const visited = storeWorld({ initial: { noFirstVisit: 'true' } });
    const b = boot(visited);
    await b.load();
    assert.equal(b.fl.lastRun().backups.pre2, 'written', 'noFirstVisit is a backed-up key');
    assert.equal(kindKeys(visited, 'pre2').length, 1);
  });
});

describe('the seen keys do not make a profile non-empty (v1.3.3, D31)', () => {
  const SEEN = { 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.3.3' };

  test('a first-time visitor\'s profile after About (hw.schema, the build keys and mp.lastSeenVersion): a load and a tick take no daily, no prerelease on a new build and no pre2', async () => {
    mock.timers.setTime(new Date(2026, 11, 15, 9, 0).getTime());
    const w = storeWorld({ initial: { 'hw.schema': '2', 'mp.lastBackupBuild': 'build-0', 'mp.lastBackupVersion': '1.2.0', 'mp.lastSeenVersion': '1.3.3' } });
    const a = boot(w, 'A', { build: 'build-1' });
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'already', prerelease: 'covered', daily: 'skipped', rollOff: null });
    assert.deepEqual(w.backupKeys().filter((k) => !k.startsWith('b_shadow_')), [], 'a backup of nothing');
    mock.timers.tick(20 * 60_000);
    assert.deepEqual({ ...(await finish(dailyTick(a.store, a.fl))) }, { status: 'skipped' });
    assert.deepEqual(kindKeys(w, 'daily'), []);
  });

  test('the seen keys before v2\'s first load (a seed, a hand-made profile): no pre2, hw.schema written, the store ready and writable (mutation: NOT_COUNTED_KEYS without mp.lastSeenVersion)', async () => {
    for (const initial of [{ 'mp.lastSeenVersion': '1.3.3' }, { 'mp.welcomed': '1' }, SEEN]) {
      const w = storeWorld({ initial });
      const a = boot(w);
      const st = await a.load();
      assert.equal(st.phase, 'ready', JSON.stringify(initial));
      assert.equal(st.readOnly, null);
      assert.equal(a.fl.lastRun().backups.pre2, 'empty');
      assert.deepEqual(w.backupKeys().filter((k) => !k.startsWith('b_shadow_')), []);
      assert.equal(w.read('hw.schema'), '2');
      for (const [k, v] of Object.entries(initial)) assert.equal(w.read(k), v, 'the seen keys are left as they were');
      await a.store.close();
    }
  });

  test('one other key still counts: the seen keys beside noFirstVisit take a pre2', async () => {
    const w = storeWorld({ initial: { ...SEEN, noFirstVisit: 'true' } });
    const a = boot(w);
    await a.load();
    assert.equal(a.fl.lastRun().backups.pre2, 'written');
    assert.equal(kindKeys(w, 'pre2').length, 1);
  });
});

describe('the migrate hook\'s own gate (item 13)', () => {
  test('load({ migrate }) alone over a profile with data: read-only first-load, a notice with no cause, hw.schema absent, no b_pre2', async () => {
    const w = storeWorld({ initial: LEGACY() });
    const fl = createFirstLoad({ app: '1.3.0', build: 'build-1' });
    const t = w.tab('A', { app: '1.3.0', build: 'build-1' });
    stores.push(t.store);
    const st = await finish(t.store.load({ migrate: fl.migrate }), 400);
    await t.store.idle();
    assert.equal(st.phase, 'read-only');
    assert.equal(st.readOnly, 'first-load');
    const notice = noticeOf(st, 'read-only').notice;
    // the load's own shadow (step 5.5 comes before the migrate hook) is the one record the listing holds
    assert.deepEqual({ ...notice, backups: notice.backups.map((b) => b.kind) }, { kind: 'pre2', cause: null, complete: true, backups: ['shadow'] });
    assert.equal(w.read('hw.schema'), null);
    assert.equal(fl.lastRun().migrate, 'refused');
    assert.equal(kindKeys(w, 'pre2').length, 0);
  });

  test('a direct fl.migrate in a test-held lock on the same state gives the same result', async () => {
    const w = storeWorld({ initial: LEGACY() });
    const a = boot(w);
    await finish(a.store.load(), 400);
    await a.store.idle();
    const res = await finish(inLock(a, (held, env) => a.fl.migrate(held, env)));
    assert.equal(res.ok, false);
    assert.deepEqual({ ...res.notice, backups: res.notice.backups.map((b) => b.kind) }, { kind: 'pre2', cause: null, complete: true, backups: ['shadow'] });
    assert.equal(w.read('hw.schema'), null);
    assert.equal(a.fl.lastRun().migrate, 'refused');
  });

  test('the hold\'s record: a listing that fails after the pre2 was written does not turn the met gate into a refusal', async () => {
    const w = storeWorld({ initial: LEGACY() });
    let after = false;
    w.fake.onRequest = ({ op, key, store }) => {
      if (op === 'put' && typeof key === 'string' && key.startsWith('b_pre2_')) after = true;
      return after && op === 'getAllKeys' && store === 'files' ? { kind: 'error', name: 'TimeoutError' } : undefined;
    };
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.equal(noticeOf(st, 'read-only'), undefined);
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(a.fl.lastRun().migrate, 'written');
  });

  test('a classic write between the hooks on an empty profile: backups says empty, migrate re-checks, lists, finds no b_pre2 and refuses', async () => {
    const w = storeWorld({ initial: {} });
    const a = boot(w);
    await finish(a.store.load(), 400);
    await a.store.idle();
    // the plain load wrote nothing that makes the profile non-empty? (it wrote the seal and the shadow: they are backed-up keys) -> start clean
    w.origin.write('hw.tasksSeal', null);
    w.origin.write('hw.tasks', null);
    w.origin.write(LOCK_GEN_KEY, null);
    const fl = createFirstLoad({ app: '1.3.0', build: 'build-1' });
    const out = await finish(inLock(a, async (held, env) => {
      const first = await fl.backups(held, env);
      const empty = fl.lastRun().backups.pre2;
      sealedWrite(w, L0); // a classic tab writes its first keys between the two hooks (classic takes no lock)
      const second = await fl.migrate(held, env);
      return { first, empty, second };
    }));
    assert.equal(out.empty, 'empty');
    assert.equal(out.first.ok, true);
    assert.equal(out.second.ok, false);
    assert.deepEqual({ ...out.second.notice }, { kind: 'pre2', cause: null, complete: true, backups: out.second.notice.backups });
    assert.equal(out.second.notice.backups.every((b) => b.kind !== 'pre2'), true);
    assert.equal(w.read('hw.schema'), null);
    assert.equal(fl.lastRun().migrate, 'refused');
  });
});

describe('a newer hw.schema (§4.5, §4.9, item 11)', () => {
  test('both hooks called directly refuse: ok false, a schema-newer notice, nothing written, lastRun says newer', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.schema': '2' }, backups: [PRE2()] });
    const a = boot(w);
    await finish(a.store.load(), 400);
    await a.store.idle();
    w.origin.write('hw.schema', '3');
    const gen = w.read(LOCK_GEN_KEY);
    const before = writes(w).length;
    const putsBefore = putsIn(w).length;
    const fl = createFirstLoad({ app: '1.3.0', build: 'build-9' });
    const out = await finish(inLock(a, async (held, env) => ({ b: await fl.backups(held, env), m: await fl.migrate(held, env) })));
    assert.deepEqual({ ...out.b }, { ok: false, notice: { kind: 'schema-newer' } });
    assert.deepEqual({ ...out.m }, { ok: false, notice: { kind: 'schema-newer' } });
    assert.ok(Object.isFrozen(out.b) && Object.isFrozen(out.b.notice));
    assert.equal(fl.lastRun().backups.pre2, 'newer');
    assert.equal(fl.lastRun().migrate, 'newer');
    assert.equal(writes(w).length, before, 'nothing written by the hooks');
    assert.equal(putsIn(w).length, putsBefore, 'no b_ put');
    assert.equal(w.read(LOCK_GEN_KEY), gen);
    assert.equal(w.read('hw.schema'), '3');
  });

  test('written by another tab while the load waits for the lock: read-only schema-newer, hw.schema stays 3, no b_ record, B and V unchanged', async () => {
    const w = storeWorld({ initial: LEGACY() });
    const a = boot(w);
    const { release, held } = holdLock();
    await settle(0);
    const p = a.store.load(a.hooks);
    await settle(300);
    w.origin.write('hw.schema', '3');
    release();
    await finish(held);
    const st = await finish(p, 400);
    await a.store.idle();
    assert.equal(st.phase, 'read-only');
    assert.equal(st.readOnly, 'schema-newer');
    assert.equal(w.read('hw.schema'), '3');
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(w.read('mp.lastBackupBuild'), null);
    assert.equal(w.read('mp.lastBackupVersion'), null);
  });

  test('a store loaded unreadable, then hw.schema 3 and a readable sealed list from another tab: read-only schema-newer, nothing written', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json', noFirstVisit: 'true' } });
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.readOnly, 'unreadable');
    assert.deepEqual(w.backupKeys(), [], 'no hook ran');
    w.origin.write('hw.schema', '3');
    sealedWrite(w, L0);
    await settle(1000);
    await a.store.idle();
    assert.equal(a.store.state().readOnly, 'schema-newer');
    assert.equal(w.read('hw.schema'), '3');
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(w.read('mp.lastBackupBuild'), null);
  });
});

describe('the daily backup (item 15)', () => {
  test('a load on a day with no first-load backup takes one; a load the same day does not', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    const a = boot(w, 'A');
    await a.load();
    assert.equal(a.fl.lastRun().backups.prerelease, 'current');
    assert.equal(a.fl.lastRun().backups.daily, 'written');
    assert.equal(kindKeys(w, 'daily').length, 1);
    await a.store.close();
    const b = boot(w, 'B');
    await b.load();
    assert.equal(b.fl.lastRun().backups.daily, 'not-due');
    assert.equal(kindKeys(w, 'daily').length, 1);
  });

  test('a newest daily dated tomorrow makes it not due', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2(), rawBackup('daily', NOW + DAY)] });
    const a = boot(w);
    await a.load();
    assert.equal(a.fl.lastRun().backups.daily, 'not-due');
    assert.equal(kindKeys(w, 'daily').length, 1);
  });

  test('dailyTick: not due at 23:50, written at 00:10 the next day (the notice dismissed), then not due again', async () => {
    mock.timers.setTime(new Date(2026, 11, 15, 23, 0).getTime());
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    const a = boot(w);
    await a.load();
    assert.equal(kindKeys(w, 'daily').length, 1, 'today\'s daily, from the load');
    a.store.noteBackupFailure({ kind: 'daily', cause: 'full' });
    assert.ok(noticeIds(a.store.state()).includes('backup-failed:daily'));
    mock.timers.setTime(new Date(2026, 11, 15, 23, 50).getTime());
    const r1 = await finish(dailyTick(a.store, a.fl));
    assert.deepEqual({ ...r1 }, { status: 'not-due' });
    assert.ok(noticeIds(a.store.state()).includes('backup-failed:daily'), 'a tick that takes nothing leaves the notice');
    mock.timers.setTime(new Date(2026, 11, 16, 0, 10).getTime());
    const r2 = await finish(dailyTick(a.store, a.fl));
    assert.equal(r2.status, 'written');
    assert.match(r2.id, /^b_daily_\d+$/);
    assert.equal(kindKeys(w, 'daily').length, 2);
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:daily'), false, 'a written daily dismisses the notice');
    const r3 = await finish(dailyTick(a.store, a.fl));
    assert.deepEqual({ ...r3 }, { status: 'not-due' });
    assert.equal(a.store.state().busy, false);
  });

  test('a tick whose listing fails is unknown and notes nothing; a tick on a read-only store is refused and notes nothing', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    const a = boot(w);
    await a.load();
    mock.timers.tick(DAY);
    w.fake.onRequest = ({ op, store }) => (op === 'getAllKeys' && store === 'files' ? { kind: 'error', name: 'UnknownError' } : undefined);
    const r = await finish(dailyTick(a.store, a.fl));
    assert.deepEqual({ ...r }, { status: 'unknown', cause: 'unavailable' });
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:daily'), false);
    w.fake.onRequest = null;
    await a.store.close();

    const w2 = storeWorld({ initial: LEGACY() });
    w2.fake.onRequest = (rq) => (putOf('b_pre2_')(rq) ? quota : undefined);
    const b = boot(w2);
    await b.load();
    w2.fake.onRequest = null;
    const gen = w2.read(LOCK_GEN_KEY);
    const refused = await finish(dailyTick(b.store, b.fl));
    assert.deepEqual([refused.status, refused.reason], ['refused', 'read-only']);
    assert.equal(noticeIds(b.store.state()).includes('backup-failed:daily'), false);
    assert.equal(w2.read(LOCK_GEN_KEY), gen);
  });

  test('a tick behind another tab\'s 25 s hold waits: busy stays false, the lock-wait notice shows after 20 s and goes at the grant, the daily is written', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    const a = boot(w);
    await a.load();
    mock.timers.tick(DAY);
    const { release, held } = holdLock();
    await settle(0);
    const p = dailyTick(a.store, a.fl);
    await settle(BUSY_AFTER_MS + 100);
    assert.equal(a.store.state().busy, false);
    await settle(LOCK_WAIT_MS - BUSY_AFTER_MS);
    assert.ok(noticeIds(a.store.state()).includes('lock-wait'));
    await settle(5000);
    assert.equal(a.store.state().busy, false);
    release();
    await finish(held);
    const r = await finish(p);
    assert.equal(r.status, 'written');
    assert.equal(noticeIds(a.store.state()).includes('lock-wait'), false);
    assert.equal(kindKeys(w, 'daily').length, 2);
  });

  test('close() while the tick waits: failed closed, no backup-failed notice, no throw', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    const a = boot(w);
    await a.load();
    mock.timers.tick(DAY);
    const { release, held } = holdLock();
    await settle(0);
    const p = dailyTick(a.store, a.fl);
    await settle(500);
    await finish(a.store.close());
    const r = await finish(p);
    assert.deepEqual([r.status, r.cause], ['failed', 'closed']);
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:daily'), false);
    release();
    await finish(held);
  });

  test('a run that fails without calling fn (a stale stub) is returned as it is and noted nowhere; fl.daily failing full is noted; a bad argument is a TypeError', async () => {
    const calls = [];
    const stub = {
      run: async () => ({ status: 'failed', cause: 'stale', ctx: {} }),
      noteBackupFailure: (f) => calls.push(['note', f]),
      dismissNotice: (id) => calls.push(['dismiss', id]),
    };
    const fl = createFirstLoad({ app: '1.3.0', build: 'build-1' });
    const r = await dailyTick(stub, fl);
    assert.deepEqual({ ...r }, { status: 'failed', cause: 'stale', ctx: {} });
    assert.deepEqual(calls, []);
    const failing = { ...stub, run: async (name, fn) => fn({ held: null, env: null }) };
    const fake = { daily: async () => ({ status: 'failed', cause: 'full' }) };
    const out = await dailyTick(failing, fake);
    assert.deepEqual({ ...out }, { status: 'failed', cause: 'full' });
    assert.deepEqual(calls, [['note', { kind: 'daily', cause: 'full' }]]);
    const lock = { daily: async () => ({ status: 'failed', cause: 'lock' }) };
    await dailyTick(failing, lock);
    assert.equal(calls.length, 1, 'a lock failure is not a backup cause');
    for (const [s, f] of [[null, fl], [stub, null], [{}, fl], [stub, {}]]) {
      await assert.rejects(dailyTick(s, f), (e) => e instanceof TypeError && /^dailyTick: /.test(e.message));
    }
  });
});

describe('three tabs and the hooks running again (§7 test 15 in Node)', () => {
  test('three stores loaded together over one world: one pre2 and one hw.schema write; three more of a new build: one prerelease', async () => {
    const w = storeWorld({ initial: LEGACY() });
    const tabs = ['A', 'B', 'C'].map((l) => boot(w, l, { build: 'build-1' }));
    await finish(Promise.all(tabs.map((t) => t.store.load(t.hooks))), 800);
    for (const t of tabs) await t.store.idle();
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(w.writesOf('hw.schema').length, 1);
    assert.equal(tabs.filter((t) => t.fl.lastRun().backups.pre2 === 'written').length, 1);
    assert.equal(tabs.filter((t) => t.fl.lastRun().migrate === 'written').length, 1);
    for (const t of tabs) assert.equal(t.store.state().phase, 'ready');
    await finish(Promise.all(tabs.map((t) => t.store.close())), 400);

    const next = ['D', 'E', 'F'].map((l) => boot(w, l, { app: '1.3.1', build: 'build-2' }));
    await finish(Promise.all(next.map((t) => t.store.load(t.hooks))), 800);
    for (const t of next) await t.store.idle();
    assert.equal(kindKeys(w, 'prerelease').length, 1);
    assert.equal(kindKeys(w, 'pre2').length, 1);
  });

  test('a store loaded over an unreadable list runs no hook; a readable sealed list from another tab runs them (one pre2, hw.schema); running them again writes nothing', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json', noFirstVisit: 'true' } });
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.readOnly, 'unreadable');
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(a.fl.lastRun().backups, null);
    sealedWrite(w, L0);
    await settle(1500);
    await a.store.idle();
    assert.equal(a.store.state().phase, 'ready');
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(a.fl.lastRun().backups.pre2, 'written');
    const before = writes(w).length;
    const again = await finish(inLock(a, async (held, env) => ({ b: await a.fl.backups(held, env), m: await a.fl.migrate(held, env) })));
    assert.equal(again.b.ok, true);
    assert.equal(again.m.ok, true);
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'already', prerelease: 'current', daily: 'not-due', rollOff: null });
    assert.equal(a.fl.lastRun().migrate, 'already');
    assert.equal(writes(w).length, before, 'nothing written by the second run');
  });
});

describe('preview mode (§4.10, item 17)', () => {
  const snapshot = (w) => ({
    keys: Object.fromEntries(w.origin.map),
    real: w.fake.records(FILES_DB, 'files').map(([k]) => k).sort(),
  });

  function previewTab(w, copy, label = 'P', opts = {}) {
    const o = createFakeOrigin({ initial: copy });
    const t = o.tab(label);
    const local = createLocalAdapter({ storage: t.storage, events: t.events });
    const a = boot(w, label, { mode: 'preview', local, ...opts });
    return { a, o };
  }

  test('a preview store over a copy takes its pre2 in mpPreview and sets the copy\'s hw.schema; the real database and origin are unchanged', async () => {
    const w = storeWorld({ initial: LEGACY() });
    const realBefore = snapshot(w);
    const { a, o } = previewTab(w, LEGACY());
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.equal(o.map.get('hw.schema'), '2');
    assert.equal(o.map.get('mp.lastBackupBuild'), 'build-1');
    const preview = w.fake.records(PREVIEW_DB, 'files').map(([k]) => k);
    assert.equal(preview.filter((k) => k.startsWith('b_pre2_')).length, 1);
    assert.equal(a.fl.lastRun().backups.pre2, 'written');
    assert.deepEqual(snapshot(w), realBefore, 'the real keys and the real database are untouched');
  });

  test('a copy carrying hw.schema 2 is already migrated: it takes a prerelease in mpPreview, not a pre2', async () => {
    const w = storeWorld({ initial: { ...LEGACY(), 'hw.schema': '2' }, backups: [PRE2()] });
    const realBefore = snapshot(w);
    const { a, o } = previewTab(w, { ...LEGACY(), 'hw.schema': '2' });
    await a.load();
    const preview = w.fake.records(PREVIEW_DB, 'files').map(([k]) => k);
    assert.equal(preview.filter((k) => k.startsWith('b_pre2_')).length, 0);
    assert.equal(preview.filter((k) => k.startsWith('b_prerelease_')).length, 1, 'a real b_pre2 is invisible to the preview listing, but S says migrated');
    assert.equal(a.fl.lastRun().backups.pre2, 'already');
    assert.equal(o.map.get('mp.lastBackupBuild'), 'build-1');
    assert.deepEqual(snapshot(w), realBefore);
  });
});

describe('fix loop 1 (D4-1, D4-3 and C4-5): the tick reads hw.schema first, an empty profile takes no daily and no prerelease', () => {
  test('D4-1: a ready store, hw.schema 3 stored by another tab, a tick the next day: newer, nothing listed, no b_daily_, no write, no notice', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().phase, 'ready');
    w.origin.write('hw.schema', '3');
    mock.timers.tick(DAY);
    const dailiesBefore = kindKeys(w, 'daily');
    const keysBefore = w.backupKeys();
    const lockGen = w.read(LOCK_GEN_KEY);
    const logBefore = w.origin.log.length;
    let listings = 0;
    w.fake.onRequest = ({ op, store }) => {
      if (op === 'getAllKeys' && store === 'files') listings += 1;
      return undefined;
    };
    const r = await finish(dailyTick(a.store, a.fl));
    assert.deepEqual({ ...r }, { status: 'newer' });
    assert.equal(listings, 0, 'nothing is listed');
    assert.deepEqual(kindKeys(w, 'daily'), dailiesBefore);
    assert.deepEqual(w.backupKeys(), keysBefore, 'no backup written, no retention, no delete');
    assert.equal(w.read(LOCK_GEN_KEY), lockGen, 'a hold that wrote nothing leaves mp.lockGen');
    assert.deepEqual(w.origin.log.slice(logBefore).filter((e) => e.tab !== null), [], 'this store wrote no key');
    assert.equal(w.read('hw.schema'), '3');
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:daily'), false);
  });

  test('D4-1: a hw.schema read that throws on the tick is failed unavailable, lists nothing, writes nothing and is no backup failure', async () => {
    const w = storeWorld({ initial: MIGRATED(), backups: [PRE2()] });
    let armed = false;
    const a = boot(w, 'A', {
      wrap: (st) => ({
        get length() { return st.length; },
        key: (i) => st.key(i),
        getItem: (k) => {
          if (armed && k === 'hw.schema') throw new Error('storage unavailable');
          return st.getItem(k);
        },
        setItem: (k, v) => st.setItem(k, v),
        removeItem: (k) => st.removeItem(k),
      }),
    });
    await a.load();
    mock.timers.tick(DAY);
    const keysBefore = w.backupKeys();
    const logBefore = w.origin.log.length;
    let listings = 0;
    w.fake.onRequest = ({ op, store }) => {
      if (op === 'getAllKeys' && store === 'files') listings += 1;
      return undefined;
    };
    armed = true;
    const r = await finish(dailyTick(a.store, a.fl));
    assert.deepEqual({ ...r }, { status: 'failed', cause: 'unavailable', stage: 'schema' });
    assert.equal(listings, 0);
    assert.deepEqual(w.backupKeys(), keysBefore);
    assert.deepEqual(w.origin.log.slice(logBefore).filter((e) => e.tab !== null), []);
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:daily'), false, 'not a backup failure');
  });

  test('D4-3: an empty profile\'s tick writes no b_daily_ (skipped); the first task the same day makes the next tick write one', async () => {
    mock.timers.setTime(new Date(2026, 11, 15, 9, 0).getTime());
    const w = storeWorld({ initial: {} });
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().phase, 'ready');
    assert.equal(a.fl.lastRun().backups.daily, 'skipped');
    mock.timers.tick(20 * 60_000);
    const r1 = await finish(dailyTick(a.store, a.fl));
    assert.deepEqual({ ...r1 }, { status: 'skipped' });
    assert.deepEqual(kindKeys(w, 'daily'), []);
    const added = await finish(a.store.addItem({ title: 'first task' }));
    assert.equal(added.status, 'written');
    mock.timers.tick(20 * 60_000);
    const r2 = await finish(dailyTick(a.store, a.fl));
    assert.equal(r2.status, 'written');
    assert.equal(kindKeys(w, 'daily').length, 1);
    assert.ok((await w.blobKeys(r2.id))['hw.tasks'].includes('first task'), 'the daily holds the first task');
  });

  test('D4-3: a profile with hw.schema 2 and the build keys only takes no daily on the load either; one holding noFirstVisit does', async () => {
    const empty = storeWorld({ initial: { 'hw.schema': '2', 'mp.lastBackupBuild': 'build-1', 'mp.lastBackupVersion': '1.3.0' } });
    const a = boot(empty);
    await a.load();
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'already', prerelease: 'current', daily: 'skipped', rollOff: null });
    assert.deepEqual(kindKeys(empty, 'daily'), []);
    const visited = storeWorld({ initial: { 'hw.schema': '2', 'mp.lastBackupBuild': 'build-1', 'mp.lastBackupVersion': '1.3.0', noFirstVisit: 'true' } });
    const b = boot(visited);
    await b.load();
    assert.equal(b.fl.lastRun().backups.daily, 'written');
  });

  test('C4-5: hw.schema 2 and build keys only on a new build: no b_prerelease_, covered, B and V written, no daily; a profile with data still takes one', async () => {
    const empty = storeWorld({ initial: { 'hw.schema': '2', 'mp.lastBackupBuild': 'build-0', 'mp.lastBackupVersion': '1.2.0' } });
    const a = boot(empty, 'A', { build: 'build-1' });
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    assert.deepEqual({ ...a.fl.lastRun().backups }, { pre2: 'already', prerelease: 'covered', daily: 'skipped', rollOff: null });
    assert.deepEqual(empty.backupKeys().filter((k) => !k.startsWith('b_shadow_')), []);
    assert.equal(empty.read('mp.lastBackupBuild'), 'build-1');
    assert.equal(empty.read('mp.lastBackupVersion'), '1.3.0');
    const full = storeWorld({ initial: MIGRATED({ 'mp.lastBackupBuild': 'build-0', 'mp.lastBackupVersion': '1.2.0' }), backups: [PRE2()] });
    const b = boot(full, 'A', { build: 'build-1' });
    await b.load();
    assert.equal(b.fl.lastRun().backups.prerelease, 'written');
    assert.equal(kindKeys(full, 'prerelease').length, 1);
  });

  test('C4-5: an empty profile on a rollback still leaves B and V alone', async () => {
    const empty = storeWorld({ initial: { 'hw.schema': '2', 'mp.lastBackupBuild': 'build-9', 'mp.lastBackupVersion': '2.0.0' } });
    const a = boot(empty, 'A', { build: 'build-1' });
    await a.load();
    assert.equal(a.fl.lastRun().backups.prerelease, 'rollback');
    assert.equal(empty.read('mp.lastBackupBuild'), 'build-9');
    assert.equal(empty.read('mp.lastBackupVersion'), '2.0.0');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Fix loop 1, C4-1: a dead token after each await of migrate.js
// ---------------------------------------------------------------------------------------------------------------------------------

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const quotaError = () => new DOMException('full', 'QuotaExceededError');

/**
 * The file store with its calls scripted: `script(name, n, args)` (n counts the calls of that method, from 1) answers `undefined` (the call passes
 * through), `{ reject }` (it rejects at once), `{ before }` (`await before(files)`, with the real store, then the call passes through: another tab's
 * work between two steps) or `{ stall: true, reject? }` (the call is held until `release()`, then it rejects with `reject` or passes through). `reached` resolves when the stalled call starts, `calls` lists every call and `after` the calls started after the release.
 */
function scripted(files, script) {
  const calls = [];
  const after = [];
  const counts = {};
  let released = false;
  const reached = deferred();
  const gate = deferred();
  const out = { ...files };
  for (const name of ['get', 'putFile', 'putBackup', 'delete', 'listBackupIds']) {
    out[name] = async (...args) => {
      counts[name] = (counts[name] ?? 0) + 1;
      calls.push(name);
      if (released) after.push(name);
      const act = script(name, counts[name], args) ?? {};
      if (act.stall) {
        reached.resolve();
        await gate.promise;
      }
      if (act.reject) throw act.reject;
      if (act.before) await act.before(files);
      return files[name](...args);
    };
  }
  return { files: out, reached: reached.promise, release: () => { released = true; gate.resolve(); }, calls, after };
}

/**
 * Runs `hook(held, env)` in a lock whose callback ends as soon as the scripted call is stalled (the token dies with that await pending), then
 * releases the call and lets the hook go on. Resolves `{ res, calls, after, writesAfter }`: the hook's result, the file-store calls the hook made
 * after the token died, and the keys this tab wrote after it (the lock counter apart).
 */
async function deadHook(w, a, script, hook) {
  const sc = scripted(a.store.fileStore(), script);
  let hookP;
  await finish(withTasksLock((held) => {
    hookP = hook(held, { local: a.local, files: sc.files });
    return sc.reached;
  }, { mode: 'real', local: a.local }));
  const before = writes(w).length;
  sc.release();
  const res = await finish(hookP);
  const writesAfter = writes(w).slice(before).filter((e) => e.key !== LOCK_GEN_KEY).map((e) => `${e.op} ${e.key}`);
  return { res, calls: sc.calls, after: sc.after, writesAfter };
}

const stall = (name, nth = 1, reject) => (n, i) => (n === name && i === nth ? { stall: true, reject } : undefined);
/** A script that is the first answering one of its parts. */
const together = (...parts) => (name, n, args) => {
  for (const p of parts) {
    const act = p(name, n, args);
    if (act !== undefined) return act;
  }
  return undefined;
};
const rejectOn = (name, nth, error) => (n, i) => (n === name && i === nth ? { reject: error } : undefined);
const DAILIES = () => [rawBackup('daily', NOW - 10 * DAY), rawBackup('daily', NOW - 9 * DAY), rawBackup('daily', NOW - 8 * DAY)];
const DEAD = { ok: false };

/** A loaded store (no hooks) over `initial`, and its own `createFirstLoad` (build-1 of 1.3.0). */
async function loaded(initial, backups) {
  const w = storeWorld({ initial, backups });
  const a = boot(w);
  await finish(a.store.load(), 400);
  await a.store.idle();
  return { w, a };
}

describe('C4-1: the token dies during each await of the hooks: {ok:false} (failed lock for daily), no B, V, S or mp.lastRollOff, no further call', () => {
  // Every case runs the hook in a lock that is left while one file-store call is pending, then lets the call end. A check that is missing makes the
  // hook go on: a key written, a listing or a delete after the death. Four checks have no case, because no ordering reaches them (a token ends only
  // when the lock's callback returns, so it can't die between two lines with no await between them): the roll-off's `isHeld` before
  // `recomputeProtected` (the loop's two checks end the roll-off first, and no await follows them); `writeSchema`'s own check (its callers
  // are `migrate`'s first synchronous step, the record gate in that step, and the line right after the check that follows the listing: the token is
  // live at each); and the record gate's `isHeld` in `migrate` (no await since `assertEnv`). They are belt and braces.

  test('backups, the id listing (step 2): an empty profile writes neither B nor V, a profile with data takes no pre2 and lists no more', async () => {
    const empty = await loaded({});
    for (const k of ['hw.tasksSeal', 'hw.tasks', LOCK_GEN_KEY]) empty.w.origin.write(k, null);
    const e = await deadHook(empty.w, empty.a, stall('listBackupIds'), (held, env) => empty.a.fl.backups(held, env));
    assert.deepEqual({ ...e.res }, DEAD);
    assert.deepEqual(e.after, []);
    assert.deepEqual(e.writesAfter, [], 'neither B nor V');
    assert.equal(empty.w.read('mp.lastBackupBuild'), null);

    const legacy = await loaded(LEGACY());
    const l = await deadHook(legacy.w, legacy.a, stall('listBackupIds'), (held, env) => legacy.a.fl.backups(held, env));
    assert.deepEqual({ ...l.res }, DEAD);
    assert.deepEqual(l.after, [], 'no second listing, no put');
    assert.deepEqual(l.writesAfter, []);
    assert.equal(kindKeys(legacy.w, 'pre2').length, 0);
  });

  test('backups, the pre2 put (step 3): the put lands, but B and V are not written and the hook says {ok:false} without a notice', async () => {
    const { w, a } = await loaded(LEGACY());
    const r = await deadHook(w, a, stall('putBackup'), (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after, []);
    assert.deepEqual(r.writesAfter, []);
    assert.equal(w.read('mp.lastBackupBuild'), null);
    assert.equal(w.read('mp.lastBackupVersion'), null);
    assert.equal(kindKeys(w, 'pre2').length, 1, 'the put that was in flight completed');
  });

  test('backups, the prerelease put (step 4): B and V stay as they were, and no daily is tried', async () => {
    const { w, a } = await loaded(MIGRATED({ 'mp.lastBackupBuild': 'build-0' }), [PRE2()]);
    const r = await deadHook(w, a, stall('putBackup'), (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after, []);
    assert.deepEqual(r.writesAfter, []);
    assert.equal(w.read('mp.lastBackupBuild'), 'build-0');
    assert.equal(kindKeys(w, 'prerelease').length, 1);
  });

  test('backups, the daily put (step 5): {ok:false}, not {ok:true} with a failed daily', async () => {
    const { w, a } = await loaded(MIGRATED(), [PRE2()]);
    const r = await deadHook(w, a, stall('putBackup'), (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after, []);
    assert.deepEqual(r.writesAfter, []);
    assert.equal(kindKeys(w, 'daily').length, 1, 'the put that was in flight completed');
  });

  test('daily, the id listing (the hook\'s first await) and the daily put (dailyStep): failed lock, nothing listed or written after the death', async () => {
    const listing = await loaded(MIGRATED(), [PRE2()]);
    const l = await deadHook(listing.w, listing.a, stall('listBackupIds'), (held, env) => listing.a.fl.daily(held, env));
    assert.deepEqual({ ...l.res }, { status: 'failed', cause: 'lock' });
    assert.deepEqual(l.after, [], 'no second listing for the daily');
    assert.deepEqual(l.writesAfter, []);
    assert.equal(kindKeys(listing.w, 'daily').length, 0);

    const put = await loaded(MIGRATED(), [PRE2()]);
    const p = await deadHook(put.w, put.a, stall('putBackup'), (held, env) => put.a.fl.daily(held, env));
    assert.deepEqual({ ...p.res }, { status: 'failed', cause: 'lock' }, 'a daily that landed after the death is not reported as written');
    assert.deepEqual(p.after, []);
    assert.deepEqual(p.writesAfter, []);
    assert.equal(kindKeys(put.w, 'daily').length, 1, 'the put that was in flight completed');
  });

  test('migrate, its own listing (step 3): no notice (a dead token is not "no pre2"), and with a pre2 listed no hw.schema write', async () => {
    const none = await loaded(LEGACY());
    const n = await deadHook(none.w, none.a, stall('listBackupIds'), (held, env) => none.a.fl.migrate(held, env));
    assert.deepEqual({ ...n.res }, DEAD, 'no notice: the listing proved nothing');
    assert.equal(none.a.fl.lastRun().migrate, 'refused');
    assert.deepEqual(n.writesAfter, []);
    assert.equal(none.w.read('hw.schema'), null);

    const some = await loaded(LEGACY(), [PRE2()]);
    const s = await deadHook(some.w, some.a, stall('listBackupIds'), (held, env) => some.a.fl.migrate(held, env));
    assert.deepEqual({ ...s.res }, DEAD);
    assert.equal(some.a.fl.lastRun().migrate, 'refused');
    assert.deepEqual(s.writesAfter, []);
    assert.equal(some.w.read('hw.schema'), null, 'S is never written with a dead token');
  });

  test('roll-off, entry (item 14 step 1): the first put dies full after the token did: nothing is read, listed or written', async () => {
    const { w, a } = await loaded(MIGRATED({ 'mp.lastBackupBuild': 'build-0' }), [PRE2(), ...DAILIES()]);
    const r = await deadHook(w, a, stall('putBackup', 1, quotaError()), (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after, [], 'no listing for the roll-off');
    assert.deepEqual(r.writesAfter, []);
    assert.equal(w.read('mp.lastRollOff'), null);
    assert.equal(kindKeys(w, 'daily').length, 3, 'nothing was removed');
  });

  test('roll-off, its listing (step 2): the record mp.lastRollOff is not written and nothing is removed', async () => {
    const { w, a } = await loaded(MIGRATED({ 'mp.lastBackupBuild': 'build-0' }), [PRE2(), ...DAILIES()]);
    // listings: the hook's own (1), createBackup's before the failing put (2), the roll-off's (3)
    const script = together(rejectOn('putBackup', 1, quotaError()), stall('listBackupIds', 3));
    const r = await deadHook(w, a, script, (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after.filter((n) => n !== 'get'), [], 'the listing\'s own record reads end, then nothing');
    assert.deepEqual(r.writesAfter, []);
    assert.equal(w.read('mp.lastRollOff'), null);
    assert.equal(kindKeys(w, 'daily').length, 3);
  });

  test('roll-off, the removal (step 5): the delete that was in flight lands, and no retry is made', async () => {
    const { w, a } = await loaded(MIGRATED({ 'mp.lastBackupBuild': 'build-0' }), [PRE2(), ...DAILIES()]);
    const script = together(rejectOn('putBackup', 1, quotaError()), stall('delete'));
    const r = await deadHook(w, a, script, (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after, [], 'no retry of the backup, no second removal');
    assert.deepEqual(r.writesAfter, []);
    assert.equal(kindKeys(w, 'daily').length, 2, 'the one delete in flight');
    assert.equal(kindKeys(w, 'prerelease').length, 0);
  });

  test('roll-off, the retry (step 5): a retry that dies full after the token did does not go on to the next candidate', async () => {
    const { w, a } = await loaded(MIGRATED({ 'mp.lastBackupBuild': 'build-0' }), [PRE2(), ...DAILIES()]);
    const script = together(rejectOn('putBackup', 1, quotaError()), stall('putBackup', 2, quotaError()));
    const r = await deadHook(w, a, script, (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res }, DEAD);
    assert.deepEqual(r.after, [], 'no second removal');
    assert.deepEqual(r.writesAfter, []);
    assert.equal(kindKeys(w, 'daily').length, 2, 'only the first candidate was removed');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Fix loop 1, C4-2: roll-off and empty-profile rules the brief names
// ---------------------------------------------------------------------------------------------------------------------------------

/** Runs `hook(held, env)` in a lock that stays held to its end, over the scripted file store (and `a.local`). Resolves `{ res, calls }`. */
async function liveHook(a, script, hook) {
  const sc = scripted(a.store.fileStore(), script);
  const res = await finish(withTasksLock((held) => hook(held, { local: a.local, files: sc.files }), { mode: 'real', local: a.local }));
  return { res, calls: sc.calls };
}

describe('C4-2: item 14 step 5, item 13 step 2, item 16', () => {
  test('a roll-off candidate that vanishes between the listing and its removal: the next one is still removed and the retry still runs', async () => {
    const dailies = DAILIES();
    const { w, a } = await loaded(MIGRATED({ 'mp.lastBackupBuild': 'build-0' }), [PRE2(), ...dailies]);
    const [oldest, second, third] = dailies.map((r) => r.id);
    let reads = 0;
    // the second read of the oldest daily is the removal's own (the first is the listing's): another tab deletes the record in between
    const script = together(
      rejectOn('putBackup', 1, quotaError()),
      (name, n, args) => (name === 'get' && args[0] === oldest && ++reads === 2 ? { before: (files) => files.delete(oldest) } : undefined),
    );
    const r = await liveHook(a, script, (held, env) => a.fl.backups(held, env));
    assert.deepEqual({ ...r.res, failures: [...r.res.failures] }, { ok: true, failures: [] });
    assert.equal(reads, 2);
    assert.equal(kindKeys(w, 'daily').join(), third, 'the vanished one and the second are gone, the third stays');
    assert.equal(kindKeys(w, 'prerelease').length, 1, 'the retry ran and was written');
    const run = a.fl.lastRun().backups;
    assert.equal(run.prerelease, 'written');
    assert.deepEqual({ ...run.rollOff, removed: [...run.rollOff.removed] }, { kind: 'prerelease', removed: [second], recorded: true });
    assert.notEqual(w.read('mp.lastRollOff'), null);
  });

  test('a local adapter whose keys() throws is not an empty profile: backups takes no empty shortcut and migrate writes no hw.schema', async () => {
    let armed = false;
    const w = storeWorld({ initial: LEGACY() });
    const a = boot(w, 'A', {
      wrap: (st) => ({
        get length() {
          if (armed) throw new Error('storage unavailable');
          return st.length;
        },
        key: (i) => st.key(i),
        getItem: (k) => st.getItem(k),
        setItem: (k, v) => st.setItem(k, v),
        removeItem: (k) => st.removeItem(k),
      }),
    });
    await finish(a.store.load(), 400);
    await a.store.idle();
    armed = true;
    const logBefore = writes(w).length;
    const b = await liveHook(a, () => undefined, (held, env) => a.fl.backups(held, env));
    assert.equal(b.res.ok, false, 'the pre2 could not be taken: its keys cannot be read');
    assert.equal(b.res.notice.kind, 'pre2');
    assert.equal(a.fl.lastRun().backups.pre2, 'failed', 'not "empty"');
    assert.equal(kindKeys(w, 'pre2').length, 0);
    const m = await liveHook(a, () => undefined, (held, env) => a.fl.migrate(held, env));
    assert.equal(m.res.ok, false, 'migrate lists, finds no pre2 and refuses');
    assert.equal(a.fl.lastRun().migrate, 'refused');
    armed = false;
    assert.equal(w.read('hw.schema'), null, 'hw.schema is not written');
    assert.equal(w.read('mp.lastBackupBuild'), null);
    assert.deepEqual(writes(w).slice(logBefore).filter((e) => e.key !== LOCK_GEN_KEY), [], 'no key was written');
  });

  test('migrate with the hold\'s record "existing" writes hw.schema without a second listing, even when every later listing times out', async () => {
    const { w, a } = await loaded({ ...LEGACY(), 'mp.lastBackupBuild': 'build-1', 'mp.lastBackupVersion': '1.3.0' }, [PRE2()]);
    const timeout = new DOMException('late', 'TimeoutError');
    // the hook's own listing (the first) is answered; every later one times out
    const script = (name, n) => (name === 'listBackupIds' && n > 1 ? { reject: timeout } : undefined);
    const sc = scripted(a.store.fileStore(), script);
    const out = await finish(withTasksLock(async (held) => {
      const env = { local: a.local, files: sc.files };
      const first = await a.fl.backups(held, env);
      const listingsAfterBackups = sc.calls.filter((c) => c === 'listBackupIds').length;
      const second = await a.fl.migrate(held, env);
      return { first, second, listingsAfterBackups, listingsAtEnd: sc.calls.filter((c) => c === 'listBackupIds').length };
    }, { mode: 'real', local: a.local }));
    assert.equal(a.fl.lastRun().backups.pre2, 'existing');
    assert.equal(out.first.ok, true);
    assert.deepEqual({ ...out.second }, { ok: true });
    assert.equal(out.listingsAtEnd, out.listingsAfterBackups, 'migrate listed nothing');
    assert.equal(a.fl.lastRun().migrate, 'written');
    assert.equal(w.read('hw.schema'), '2');
    assert.equal(kindKeys(w, 'pre2').length, 1, 'no second pre2');
  });
});
