// tests/unit/core-rolloff.test.js (v1.2.4, part 3, brief item 14, §7 test 7): the pressure roll-off of `src/core/migrate.js`, through the store's
// `load({ backups, migrate })` hooks over v1.2.1's fakes (tests/helpers/store-world.js), `mock.timers` driving every timer. A quota fault is
// `fake.onRequest` answering a put (by the key's prefix) or a delete with `QuotaExceededError`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the newest `prerelease` a candidate
// (the survivor check fails); `prerelease` candidates before `daily` ones (the order check fails); a roll-off on a timeout (the never-settling
// put deletes); the once-per-build check removed (the 10 loads write the record again; the same-hold case deletes more); the roll-off record
// written after the deletions (the failed-delete case has no record).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { createFirstLoad, rollOffCandidates } from '../../src/core/migrate.js';
import { SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';

// local noon, so "today" is the same local day whatever the machine's time zone
const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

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

const L0 = JSON.stringify([item('t_a', { title: 'a' }), item('t_b', { title: 'b' })]);
const quota = { kind: 'error', name: 'QuotaExceededError' };
const prefixOf = (op, prefix) => ({ op: o, key }) => o === op && typeof key === 'string' && key.startsWith(prefix);
const putOf = (prefix) => prefixOf('put', prefix);
const deleteOf = (prefix) => prefixOf('delete', prefix);
const at = (n) => NOW - n * DAY;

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

const kindKeys = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const noShadow = (w) => w.backupKeys().filter((k) => !k.startsWith('b_shadow_'));
const noticeOf = (st, id) => st.notices.find((n) => n.id === id);

/** 3 daily, 4 prerelease (two older than 30 days), one pre2 and one foreign; S '2', so only a prerelease can be taken. */
function seeded(build = 'build-0', extra = []) {
  const dailies = [rawBackup('daily', at(10)), rawBackup('daily', at(9)), rawBackup('daily', at(8))];
  const pres = [rawBackup('prerelease', at(60)), rawBackup('prerelease', at(45)), rawBackup('prerelease', at(20)), rawBackup('prerelease', at(5))];
  const pre2 = rawBackup('pre2', at(70));
  const foreign = rawBackup('foreign', at(30));
  const w = storeWorld({
    initial: { ...sealedLocal(L0), noFirstVisit: 'true', 'hw.schema': '2', 'mp.lastBackupBuild': build, 'mp.lastBackupVersion': '1.3.0' },
    backups: [...dailies, ...pres, pre2, foreign, ...extra],
  });
  return { w, dailies: dailies.map((r) => r.id), pres: pres.map((r) => r.id), pre2: pre2.id, foreign: foreign.id };
}

describe('rollOffCandidates, written out (item 14 step 3)', () => {
  const rec = (id, kind, createdAt) => ({ id, kind, createdAt });
  const set = [
    rec('b_daily_300', 'daily', 300), rec('b_daily_100', 'daily', 100), rec('b_daily_200', 'daily', 200),
    rec('b_prerelease_50', 'prerelease', 50), rec('b_prerelease_400', 'prerelease', 400), rec('b_prerelease_150', 'prerelease', 150),
    rec('b_pre2_10', 'pre2', 10), rec('b_foreign_20', 'foreign', 20), rec('b_preimport_30', 'preimport', 30), rec('b_prerestore_40', 'prerestore', 40),
    rec('b_shadow_60', 'shadow', 60), rec('b_daily_999', 'prerelease', 999), rec('b_prerelease_5', 'daily', 5),
  ];

  test('for prerelease: every daily oldest first, then every prerelease but the newest oldest first', () => {
    assert.deepEqual(rollOffCandidates(set, 'prerelease', 1000), ['b_daily_100', 'b_daily_200', 'b_daily_300', 'b_prerelease_50', 'b_prerelease_150']);
  });

  test('for daily: only the daily records older than now, oldest first', () => {
    assert.deepEqual(rollOffCandidates(set, 'daily', 1000), ['b_daily_100', 'b_daily_200', 'b_daily_300']);
    assert.deepEqual(rollOffCandidates(set, 'daily', 250), ['b_daily_100', 'b_daily_200']);
    assert.deepEqual(rollOffCandidates(set, 'daily', 100), []);
  });

  test('never a pre2, foreign, preimport, prerestore or shadow, and never a record whose id is not its kind\'s', () => {
    for (const kind of ['prerelease', 'daily']) {
      const out = rollOffCandidates(set, kind, 1000);
      for (const id of ['b_pre2_10', 'b_foreign_20', 'b_preimport_30', 'b_prerestore_40', 'b_shadow_60', 'b_daily_999', 'b_prerelease_5']) {
        assert.equal(out.includes(id), false, id);
      }
    }
    assert.deepEqual(rollOffCandidates([], 'prerelease', 1), []);
    assert.deepEqual(rollOffCandidates([rec('b_prerelease_1', 'prerelease', 1)], 'prerelease', 9), [], 'the only prerelease is the newest');
  });

  test('argument checks', () => {
    assert.throws(() => rollOffCandidates('x', 'daily', 1), (e) => e instanceof TypeError && /^rollOffCandidates: /.test(e.message));
    assert.throws(() => rollOffCandidates([], 'pre2', 1), TypeError);
    assert.throws(() => rollOffCandidates([], 'daily', NaN), TypeError);
  });
});

describe('the roll-off over a world (§7 test 7)', () => {
  test('a put that goes through after two deletions: the two oldest daily are rolled off, the backup is written, the record names the build', async () => {
    const { w, dailies, pres, pre2, foreign } = seeded();
    let n = 0;
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) && n++ < 2 ? quota : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    const report = a.fl.lastRun().backups;
    assert.equal(report.prerelease, 'written');
    assert.deepEqual({ ...report.rollOff }, { kind: 'prerelease', removed: [dailies[0], dailies[1]], recorded: true }, 'the two oldest daily, oldest first');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-1');
    const rec = JSON.parse(w.read('mp.lastRollOff'));
    assert.deepEqual(Object.keys(rec), ['build', 'date']);
    assert.equal(rec.build, 'build-1');
    assert.ok(rec.date >= NOW && rec.date < NOW + DAY);
    // the world: the seeded records minus those two daily and minus the two prerelease older than 30 days (the new backup's own retention)
    const [newPre] = kindKeys(w, 'prerelease').filter((k) => !pres.includes(k));
    assert.ok(newPre);
    assert.deepEqual(noShadow(w).sort(), [dailies[2], pres[2], pres[3], newPre, pre2, foreign].sort());
    assert.equal(noticeOf(st, 'backup-failed:prerelease'), undefined);
  });

  test('a fault that never lets it through: every daily and every non-newest prerelease deleted, in order, and nothing else; the notice says full, B is unchanged', async () => {
    const { w, dailies, pres, pre2, foreign } = seeded();
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? quota : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.equal(st.phase, 'ready');
    const report = a.fl.lastRun().backups;
    assert.equal(report.prerelease, 'failed');
    assert.deepEqual([...report.rollOff.removed], [...dailies, pres[0], pres[1], pres[2]], 'every daily first, then the prereleases but the newest, each oldest first');
    assert.deepEqual({ ...noticeOf(st, 'backup-failed:prerelease') }, { id: 'backup-failed:prerelease', kind: 'prerelease', cause: 'full' });
    assert.equal(w.read('mp.lastBackupBuild'), 'build-0');
    // what is left is the pre2, the foreign, the newest prerelease and the one daily that the load's own daily step then took
    const left = noShadow(w);
    for (const id of [pre2, foreign, pres[3]]) assert.ok(left.includes(id), id);
    assert.equal(left.filter((k) => k.startsWith('b_daily_')).length, 1);
    assert.equal(left.length, 4);
    assert.ok(JSON.parse(w.read('mp.lastRollOff')).build === 'build-1');
  });

  test('a failing daily on a load whose prerelease is current deletes only older daily records', async () => {
    const { w, dailies, pres, pre2, foreign } = seeded('build-1');
    w.fake.onRequest = (r) => (putOf('b_daily_')(r) ? quota : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.equal(a.fl.lastRun().backups.prerelease, 'current');
    assert.equal(a.fl.lastRun().backups.daily, 'failed');
    assert.deepEqual({ ...a.fl.lastRun().backups.rollOff }, { kind: 'daily', removed: dailies, recorded: true });
    assert.deepEqual({ ...noticeOf(st, 'backup-failed:daily') }, { id: 'backup-failed:daily', kind: 'daily', cause: 'full' });
    assert.deepEqual(noShadow(w).sort(), [...pres, pre2, foreign].sort(), 'no prerelease, pre2 or foreign was touched');
  });

  test('ten failing loads of one build: every deletion happens in the first, the record is written once; a new build runs one more roll-off', async () => {
    const { w } = seeded();
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? quota : undefined);
    const first = boot(w, 'L0');
    await first.load();
    await first.store.close();
    const afterFirst = noShadow(w).sort();
    for (let i = 1; i < 10; i++) {
      const a = boot(w, `L${i}`);
      await a.load();
      assert.equal(a.fl.lastRun().backups.rollOff, null, `load ${i} rolls nothing off`);
      await a.store.close();
    }
    assert.deepEqual(noShadow(w).sort(), afterFirst, 'the other nine deleted nothing');
    assert.equal(w.writesOf('mp.lastRollOff').length, 1);
    const next = boot(w, 'N', { build: 'build-2' });
    await next.load();
    assert.equal(w.writesOf('mp.lastRollOff').length, 2, 'a new build runs one more');
    assert.equal(JSON.parse(w.read('mp.lastRollOff')).build, 'build-2');
    assert.notDeepEqual(noShadow(w).sort(), afterFirst, 'and it deletes what it may (the daily the first load took)');
  });

  test('twenty failing shadow writes in a row delete nothing: the foreign and the recent prereleases survive, no roll-off record', async () => {
    const { w, pres, foreign, pre2, dailies } = seeded('build-1', [rawBackup('daily', NOW - HOUR)]);
    const seededSet = noShadow(w).sort();
    w.fake.onRequest = (r) => (putOf('b_shadow_')(r) ? quota : undefined);
    const a = boot(w);
    await a.load();
    assert.equal(a.fl.lastRun().backups.daily, 'not-due');
    for (let i = 0; i < 20; i++) {
      const r = await finish(a.store.updateItem('t_a', { title: `edit ${i}` }));
      assert.equal(r.status, 'written');
      await settle(SHADOW_DEBOUNCE_MS + 100);
      await a.store.idle();
    }
    assert.deepEqual(noShadow(w).sort(), seededSet, 'no backup was deleted');
    assert.ok(w.backupKeys().includes(foreign) && w.backupKeys().includes(pre2));
    for (const id of [...pres.slice(2), ...dailies]) assert.ok(w.backupKeys().includes(id), id);
    assert.equal(w.read('mp.lastRollOff'), null);
    assert.ok(a.store.state().notices.some((n) => n.id === 'backup-failed:shadow'));
  });
});

describe('where the roll-off stops', () => {
  test('a prerelease put that never settles deletes nothing and writes no record', async () => {
    const { w, dailies } = seeded();
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? { kind: 'never' } : undefined);
    const a = boot(w);
    const st = await a.load(11000);
    assert.equal(noticeOf(st, 'backup-failed:prerelease').cause, 'timeout');
    assert.equal(a.fl.lastRun().backups.rollOff, null);
    assert.equal(w.read('mp.lastRollOff'), null);
    // the daily step then took one, and that daily's own retention (the newest 3) dropped the oldest seeded one: that is not a roll-off
    assert.equal(kindKeys(w, 'daily').length, 3);
    for (const id of dailies.slice(1)) assert.ok(kindKeys(w, 'daily').includes(id), id);
    assert.equal(kindKeys(w, 'prerelease').length, 4);
  });

  test('a retry that fails with a timeout stops the roll-off after the first deletion', async () => {
    const { w, dailies } = seeded();
    let n = 0;
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? (n++ === 0 ? quota : { kind: 'never' }) : undefined);
    const a = boot(w);
    const st = await a.load(12000);
    assert.deepEqual([...a.fl.lastRun().backups.rollOff.removed], [dailies[0]]);
    assert.equal(noticeOf(st, 'backup-failed:prerelease').cause, 'timeout');
    assert.equal(w.read('mp.lastBackupBuild'), 'build-0');
    assert.ok(kindKeys(w, 'daily').includes(dailies[1]));
  });

  test('a removal that fails stops it, and the record was already written', async () => {
    const { w, dailies } = seeded();
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? quota : deleteOf('b_daily_')(r) ? { kind: 'error', name: 'UnknownError' } : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.deepEqual({ ...a.fl.lastRun().backups.rollOff }, { kind: 'prerelease', removed: [], recorded: true });
    assert.equal(noticeOf(st, 'backup-failed:prerelease').cause, 'full', 'the failure stays');
    assert.equal(JSON.parse(w.read('mp.lastRollOff')).build, 'build-1', 'written before the first deletion');
    for (const id of dailies) assert.ok(kindKeys(w, 'daily').includes(id), id);
  });

  test('a roll-off record that can not be written means no deletion', async () => {
    const { w, dailies, pres } = seeded();
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) ? quota : undefined);
    w.origin.failWrites(({ key }) => key === 'mp.lastRollOff');
    const a = boot(w);
    const st = await a.load();
    assert.equal(a.fl.lastRun().backups.rollOff, null);
    assert.equal(noticeOf(st, 'backup-failed:prerelease').cause, 'full');
    assert.equal(w.read('mp.lastRollOff'), null);
    // (the daily step took a daily, whose own retention dropped the oldest seeded one: not a roll-off)
    for (const id of [...dailies.slice(1), ...pres]) assert.ok(w.backupKeys().includes(id), id);
  });

  test('at most one roll-off per hold: after a prerelease roll-off that stopped, a failing daily rolls nothing off', async () => {
    const { w, dailies } = seeded();
    let deletes = 0; // only the first deletion fails: the prerelease roll-off stops there, and a second roll-off would have candidates left
    w.fake.onRequest = (r) => (putOf('b_prerelease_')(r) || putOf('b_daily_')(r) ? quota : deleteOf('b_daily_')(r) && deletes++ === 0 ? { kind: 'error', name: 'UnknownError' } : undefined);
    const a = boot(w);
    const st = await a.load();
    assert.equal(a.fl.lastRun().backups.rollOff.kind, 'prerelease');
    assert.equal(a.fl.lastRun().backups.daily, 'failed');
    assert.equal(w.writesOf('mp.lastRollOff').length, 1);
    for (const id of dailies) assert.ok(kindKeys(w, 'daily').includes(id), `${id}: the daily roll-off did not run in this hold`);
    assert.equal(noticeOf(st, 'backup-failed:daily').cause, 'full');
  });
});
