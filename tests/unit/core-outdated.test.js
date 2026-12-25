// tests/unit/core-outdated.test.js (v1.7.0, part 1, brief items 1 and 2): the store's outdated flag (`markOutdated`) and what a tab that has
// it stops: deferred deletion, any shrink of `mp.protectedFiles`, the `daily` and `prerelease` backups, the roll-off, and the retention of
// every kind but `shadow`; and what goes on: the user's own edits, imports, restores, tiles and deleted backups. Over the real adapters and
// v1.2.1's fakes (tests/helpers/store-world.js), `mock.timers` driving every timer. `both` runs a case twice, in a tab that becomes outdated
// and in one that doesn't, where the opposite must happen. The flag is timed from `fake.onRequest`, which sees a request as it is created.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): each gate taken out alone (the
// processor's two, `keepStored`'s, `dailyStep`'s, the prerelease step's, `rollOff`'s three, `retentionAfter`'s, `applyRetention`'s); the flag
// read before an await instead of after it (`recomputeProtected`, `applyRetention`, `fl.daily`); `env()` with the flag's value at its making;
// the gate inside `removeBackups`; (v1.7.3) `viewStop` and `queueUnused` without the flag; the retention's gates without the shadow's exception; `markOutdated` that emits each time or after `close`.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { withTasksLock } from '../../src/core/adapters.js';
import { applyRetention, createBackup, removeBackups } from '../../src/core/backups.js';
import { createIO } from '../../src/core/io.js';
import { createFirstLoad, dailyTick } from '../../src/core/migrate.js';
import { isOutdated, processDueDeletes, protectFiles, recomputeProtected } from '../../src/core/refs.js';
import { SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';
import { removeIconTile, saveIconTile } from '../../src/core/tiles.js';

// local noon: a backup an hour old is of today, whatever the machine's time zone
const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (days) => NOW - days * DAY;

const DUE1 = 'f_due1';
const DUE2 = 'f_due2';
const LOOSE = 'f_loose'; // in mp.protectedFiles, held by nothing
const TILE = 'f_tile';
const HELD = 'f_held'; // held by a backup only

const stores = [];
const releases = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  for (const release of releases.splice(0)) release();
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

const L0 = JSON.stringify([item('t_a', { title: 'a' }), item('t_b', { title: 'b' })]);
const MIGRATED = (extra = {}) => ({
  ...sealedLocal(L0), noFirstVisit: 'true', 'hw.schema': '2', 'mp.lastBackupBuild': 'build-1', 'mp.lastBackupVersion': '1.3.0', ...extra,
});
const due = (id) => ({ id, notBefore: NOW - HOUR });
const QUEUE = JSON.stringify([due(DUE1), due(DUE2)]);
const quota = { kind: 'error', name: 'QuotaExceededError' };
const is = (r, op, prefix) => r.op === op && typeof r.key === 'string' && r.key.startsWith(prefix);

function boot(w, label = 'A', { app = '1.3.0', build = 'build-1' } = {}) {
  const t = w.tab(label, { app, build });
  stores.push(t.store);
  return { ...t, fl: createFirstLoad({ app, build }), io: createIO({ store: t.store, local: t.local, app, build }) };
}

/** A world and its tab A, loaded without the first-load hooks (so no `daily` is taken yet) and idle, with `after` written by another tab then. */
async function setup({ initial = {}, files = [], backups = [], after = {} } = {}) {
  const w = storeWorld({ initial: MIGRATED(initial), files, backups });
  const a = boot(w);
  await finish(a.store.load(), 400);
  await finish(a.store.idle(), 400);
  assert.equal(a.store.state().phase, 'ready');
  for (const [key, value] of Object.entries(after)) w.set(key, value);
  await settle(0);
  return { w, a };
}

/** Run a case in a tab that becomes outdated when the case calls `flag()`, and in its twin, where `flag()` does nothing. */
function both(title, body) {
  for (const outdated of [true, false]) {
    test(`${title} [${outdated ? 'outdated' : 'current'}]`, async () => {
      let flagged = 0;
      await body({
        outdated,
        flag(a) {
          flagged++;
          if (outdated) a.store.markOutdated();
        },
      });
      assert.ok(flagged > 0, 'the case reached its flag');
    });
  }
}

const ids = (w) => w.records().map(([k]) => k);
const fKeys = (w) => ids(w).filter((k) => k.startsWith('f_')).sort();
const kindKeys = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const guarded = (w) => JSON.parse(w.read('mp.protectedFiles') ?? '[]');
const queued = (w) => w.queue().map((e) => e.id);
const noticeIds = (a) => a.store.state().notices.map((n) => n.id);
/** What was put or deleted in IndexedDB from entry `from` of the fake's log on: `['delete f_x', ...]`. */
const changes = (w, from) => w.fake.log.slice(from).flatMap((e) => (e.ops ?? []).map((op, i) => `${op} ${e.keys[i]}`)).filter((s) => /^(put|delete|clear) /.test(s));
const sealedWrite = (w, raw) => {
  w.set('hw.tasksSeal', sealOf(raw));
  w.set('hw.tasks', raw);
};
/** An in-lock call as the store makes it, with an env of its own. */
const inLock = (a, fn, extra = {}) => withTasksLock((held) => fn(held, { local: a.local, files: a.store.fileStore(), ...extra }), { mode: 'real', local: a.local });
function holdLock() {
  let release;
  const gate = new Promise((r) => { release = r; });
  releases.push(release);
  withTasksLock(() => gate).catch(() => {});
  return release;
}

// ---------------------------------------------------------------------------------------------------------------------------------
describe('markOutdated', () => {
  test('false at first; set once, for good, with one state event, and nothing is written', async () => {
    const { w, a } = await setup();
    const states = [];
    a.store.on('state', (s) => states.push(s.outdated));
    assert.equal(a.store.state().outdated, false);
    const [writes, requests] = [w.origin.log.length, w.fake.log.length];
    a.store.markOutdated();
    assert.equal(a.store.state().outdated, true);
    a.store.markOutdated();
    assert.deepEqual(states, [true], 'one event for two calls');
    await settle(SHADOW_DEBOUNCE_MS + 100);
    assert.equal(w.origin.log.length, writes);
    assert.equal(w.fake.log.length, requests);
    assert.equal((await finish(a.store.updateItem('t_a', { title: 'x' }))).status, 'written');
    assert.equal(a.store.state().outdated, true, 'an edit does not end it');
  });

  test('before the load: it stays through the load, whose maintenance then deletes nothing', async () => {
    const w = storeWorld({ initial: MIGRATED({ 'mp.pendingDeletes': QUEUE }), files: [DUE1, DUE2] });
    const a = boot(w);
    const states = [];
    a.store.on('state', (s) => states.push([s.phase, s.outdated]));
    a.store.markOutdated();
    assert.deepEqual(states, [['new', true]]);
    const st = await finish(a.store.load(), 400);
    await finish(a.store.idle(), 400);
    assert.deepEqual([st.phase, st.outdated], ['ready', true]);
    assert.deepEqual(fKeys(w), [DUE1, DUE2]);
    assert.equal(w.read('mp.pendingDeletes'), QUEUE);
  });

  test('in a read-only store', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json' } });
    const a = boot(w);
    assert.equal((await finish(a.store.load(), 400)).phase, 'read-only');
    a.store.markOutdated();
    assert.equal(a.store.state().outdated, true);
  });

  test('a closed store is left as it is', async () => {
    const { a } = await setup();
    await finish(a.store.close(), 400);
    let events = 0;
    a.store.on('state', () => events++);
    a.store.markOutdated();
    assert.equal(a.store.state().outdated, false);
    assert.equal(events, 0);
  });
});

describe('isOutdated(env)', () => {
  test('false without the function, else what the function says now', () => {
    let now = false;
    const env = { local: null, files: null, outdated: () => now };
    assert.equal(isOutdated({ local: null, files: null }), false);
    assert.equal(isOutdated(env), false);
    now = true;
    assert.equal(isOutdated(env), true);
  });

  test('an in-lock function refuses an env whose outdated is not a function', async () => {
    const { a } = await setup();
    await finish(inLock(a, async (held, env) => {
      assert.throws(() => protectFiles(held, env, []), (e) => e instanceof TypeError && /^protectFiles: env\.outdated /.test(e.message));
    }, { outdated: true }));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('maintain: the deletions and the protected set', () => {
  const profile = () => setup({
    files: [DUE1, DUE2, LOOSE, TILE],
    backups: [rawBackup('foreign', at(3))],
    after: { 'mp.pendingDeletes': QUEUE, 'mp.protectedFiles': JSON.stringify([LOOSE]), 'mp.tiles': JSON.stringify({ icons: [TILE] }) },
  });

  both('a run', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    flag(a);
    const from = w.fake.log.length;
    const r = await finish(a.store.maintain());
    if (outdated) {
      assert.deepEqual(r.process, { deleted: [], done: 0, dropped: 0, stopped: 'outdated', queueWrite: 'noop' });
      assert.deepEqual(changes(w, from), []);
      assert.equal(w.read('mp.pendingDeletes'), QUEUE);
      assert.deepEqual(guarded(w), [LOOSE, TILE], 'the holder that was missing is added, the unheld id stays');
    } else {
      assert.equal(r.process.stopped, null);
      assert.deepEqual(changes(w, from), [`delete ${DUE1}`, `delete ${DUE2}`]);
      assert.deepEqual(w.queue(), []);
      assert.deepEqual(guarded(w), [TILE]);
    }
  });

  both('the flag comes between two entries: the second stays, the first is done', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    w.fake.onRequest = (r) => { if (is(r, 'delete', DUE1)) flag(a); };
    const r = await finish(a.store.maintain());
    assert.deepEqual(r.process.deleted, outdated ? [DUE1] : [DUE1, DUE2]);
    assert.equal(r.process.stopped, outdated ? 'outdated' : null);
    assert.deepEqual(w.queue(), outdated ? [due(DUE2)] : []);
    assert.equal(fKeys(w).includes(DUE2), outdated);
  });

  both('the flag comes while the run waits for the lock', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    const release = holdLock();
    await settle(0);
    const run = a.store.maintain();
    await settle(100);
    flag(a);
    release();
    await finish(run);
    assert.deepEqual(guarded(w), outdated ? [LOOSE, TILE] : [TILE]);
    assert.equal(fKeys(w).includes(DUE1), outdated);
    assert.equal(w.read('mp.pendingDeletes'), outdated ? QUEUE : '[]');
  });

  both('the flag comes while the recompute reads the backups', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    w.fake.onRequest = (r) => { if (is(r, 'get', 'b_foreign_')) flag(a); };
    await finish(a.store.maintain());
    assert.deepEqual(guarded(w), outdated ? [LOOSE, TILE] : [TILE]);
    assert.equal(fKeys(w).includes(DUE1), outdated);
  });

  both('the flag comes while the processor reads the backups: the first delete is not made', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    let listings = 0;
    w.fake.onRequest = (r) => { if (r.op === 'getAllKeys' && ++listings === 2) flag(a); };
    const r = await finish(a.store.maintain());
    assert.deepEqual(guarded(w), [TILE], 'the recompute was over');
    assert.equal(r.process.stopped, outdated ? 'outdated' : null);
    assert.deepEqual(r.process.deleted, outdated ? [] : [DUE1, DUE2]);
    assert.equal(w.read('mp.pendingDeletes'), outdated ? QUEUE : '[]');
  });

  both('an unreadable mp.protectedFiles protects every file: only a current tab replaces it', async ({ outdated, flag }) => {
    const { w, a } = await setup({ after: { 'mp.protectedFiles': '{broken' } });
    flag(a);
    const r = await finish(a.store.maintain());
    assert.equal(w.read('mp.protectedFiles'), outdated ? '{broken' : '[]');
    assert.equal(r.protect.unreadable, outdated ? true : undefined);
  });

  test('processDueDeletes stops before it reads anything', async () => {
    const { a } = await setup();
    let reads = 0;
    const local = { ...a.local, get: () => { reads++; throw new Error('read'); } };
    const call = (outdated) => finish(withTasksLock((held) => processDueDeletes(held, { local, files: a.store.fileStore(), outdated: () => outdated }), { mode: 'real', local: a.local }));
    assert.equal((await call(true)).stopped, 'outdated');
    assert.equal(reads, 0);
    assert.equal((await call(false)).stopped, 'unavailable');
    assert.equal(reads, 1);
  });

  test('mayShrink true does not let an outdated tab shrink the set', async () => {
    const { w, a } = await setup({ after: { 'mp.protectedFiles': JSON.stringify([LOOSE]) } });
    const call = (outdated) => finish(inLock(a, (held, env) => recomputeProtected(held, env, { mayShrink: true }), { outdated: () => outdated }));
    assert.deepEqual((await call(true)).ids, [LOOSE]);
    assert.deepEqual(guarded(w), [LOOSE]);
    assert.deepEqual((await call(false)).ids, []);
    assert.deepEqual(guarded(w), []);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the tick\'s daily', () => {
  both('on a new day', async ({ outdated, flag }) => {
    const { w, a } = await setup({ backups: [rawBackup('daily', at(1))] });
    flag(a);
    const from = w.fake.log.length;
    const r = await finish(dailyTick(a.store, a.fl));
    assert.equal(r.status, outdated ? 'skipped' : 'written');
    assert.equal(changes(w, from).length, outdated ? 0 : 1);
    assert.equal(kindKeys(w, 'daily').length, outdated ? 1 : 2);
  });

  both('the flag comes while the tick lists the backups', async ({ outdated, flag }) => {
    const { w, a } = await setup();
    w.fake.onRequest = (r) => { if (r.op === 'getAllKeys') flag(a); };
    const r = await finish(dailyTick(a.store, a.fl));
    assert.equal(r.status, outdated ? 'skipped' : 'written');
    assert.equal(kindKeys(w, 'daily').length, outdated ? 0 : 1);
  });

  both('no notice, whether the listing or the put would fail', async ({ outdated, flag }) => {
    const { w, a } = await setup();
    flag(a);
    w.fake.onRequest = (r) => (r.op === 'getAllKeys' ? { kind: 'error', name: 'UnknownError' } : undefined);
    assert.equal((await finish(dailyTick(a.store, a.fl))).status, outdated ? 'skipped' : 'unknown');
    w.fake.onRequest = (r) => (is(r, 'put', 'b_daily_') ? quota : undefined);
    await finish(dailyTick(a.store, a.fl));
    assert.deepEqual(noticeIds(a), outdated ? [] : ['backup-failed:daily']);
  });
});

describe('the late load of a store that loaded unreadable', () => {
  async function late({ initial, backups = [], files = [] }, flag) {
    const w = storeWorld({ initial: { ...initial, 'hw.tasks': '{not json' }, backups, files });
    const a = boot(w);
    const st = await finish(a.store.load({ backups: a.fl.backups, migrate: a.fl.migrate }), 400);
    assert.equal(st.readOnly, 'unreadable');
    flag(a);
    sealedWrite(w, L0);
    await settle(1500);
    await finish(a.store.idle(), 400);
    assert.equal(a.store.state().phase, 'ready');
    return { w, a, report: a.fl.lastRun().backups };
  }

  both('another build\'s keys: the prerelease and both build keys wait, and so does the due file', async ({ outdated, flag }) => {
    const initial = MIGRATED({ 'mp.lastBackupBuild': 'build-0', 'mp.lastBackupVersion': '1.2.9', 'mp.pendingDeletes': QUEUE });
    const { w, report } = await late({ initial, files: [DUE1, DUE2] }, flag);
    assert.equal(report.pre2, 'already');
    assert.equal(report.prerelease, outdated ? 'skipped' : 'written');
    assert.equal(kindKeys(w, 'prerelease').length, outdated ? 0 : 1);
    assert.deepEqual([w.read('mp.lastBackupBuild'), w.read('mp.lastBackupVersion')], outdated ? ['build-0', '1.2.9'] : ['build-1', '1.3.0']);
    assert.deepEqual(kindKeys(w, 'daily'), []);
    assert.deepEqual(fKeys(w), outdated ? [DUE1, DUE2] : []);
    assert.equal(kindKeys(w, 'shadow').length, 1, 'the shadow is taken in both');
  });

  both('this build\'s keys: the daily waits', async ({ outdated, flag }) => {
    const { w, a, report } = await late({ initial: MIGRATED() }, flag);
    assert.equal(report.daily, outdated ? 'skipped' : 'written');
    assert.equal(kindKeys(w, 'daily').length, outdated ? 0 : 1);
    assert.deepEqual(noticeIds(a), []);
  });

  both('a pre2 that is due is taken in both: it is a hard gate', async ({ flag }) => {
    const { w, report } = await late({ initial: { noFirstVisit: 'true' } }, flag);
    assert.equal(report.pre2, 'written');
    assert.equal(kindKeys(w, 'pre2').length, 1);
    assert.equal(w.read('hw.schema'), '2');
    assert.deepEqual([kindKeys(w, 'prerelease'), kindKeys(w, 'daily')], [[], []]);
  });
});

describe('the pressure roll-off', () => {
  const OLD = [rawBackup('daily', at(10), { fileIds: [HELD] }), rawBackup('daily', at(9)), rawBackup('daily', at(8))];
  const OLD_IDS = OLD.map((r) => r.id);
  const profile = () => setup({ backups: OLD });

  both('the daily fails for space as the flag comes', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    let listedAfter = 0;
    let failed = false;
    w.fake.onRequest = (r) => {
      if (failed && r.op === 'getAllKeys') listedAfter++;
      if (!is(r, 'put', 'b_daily_')) return undefined;
      failed = true;
      flag(a);
      return quota;
    };
    const r = await finish(dailyTick(a.store, a.fl));
    assert.equal(r.status, 'failed');
    assert.equal(listedAfter === 0, outdated, 'an outdated tab does not even list for a roll-off');
    assert.deepEqual(kindKeys(w, 'daily'), outdated ? [...OLD_IDS].sort() : []);
    assert.equal(w.read('mp.lastRollOff') === null, outdated);
  });

  both('the flag comes while the roll-off lists', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    let failed = false;
    w.fake.onRequest = (r) => {
      if (is(r, 'put', 'b_daily_')) {
        failed = true;
        return quota;
      }
      if (failed && is(r, 'get', 'b_daily_')) flag(a);
      return undefined;
    };
    await finish(dailyTick(a.store, a.fl));
    assert.deepEqual(kindKeys(w, 'daily'), outdated ? [...OLD_IDS].sort() : []);
    assert.equal(w.read('mp.lastRollOff') === null, outdated);
  });

  both('the flag comes during the first removal: that one finishes with its one retry, no other starts, nothing is unprotected', async ({ outdated, flag }) => {
    const { w, a } = await profile();
    assert.deepEqual(guarded(w), [HELD]);
    let puts = 0;
    w.fake.onRequest = (r) => {
      if (is(r, 'delete', 'b_daily_')) flag(a);
      if (!is(r, 'put', 'b_daily_')) return undefined;
      puts++;
      return quota;
    };
    await finish(dailyTick(a.store, a.fl));
    assert.deepEqual(kindKeys(w, 'daily'), outdated ? OLD_IDS.slice(1).sort() : []);
    assert.equal(puts, outdated ? 2 : 4);
    assert.deepEqual(guarded(w), outdated ? [HELD] : []);
    assert.deepEqual(queued(w), [HELD], 'the removed backup\'s id is queued in both');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('retention', () => {
  const importText = (id) => JSON.stringify({ version: 1, exportedAt: '2026-12-01T00:00:00.000Z', tasks: [item(id)] });
  let n = 0;
  /** One user action (or old tab) per kind that leaves one more backup of it. */
  const ACTIONS = {
    async preimport(w, a) {
      const p = await finish(a.io.previewImport(importText(`t_new${++n}`)));
      assert.equal(p.status, 'ok');
      const r = await finish(a.io.applyImport(p.plan, { mode: 'merge' }), 400);
      assert.equal(r.status, 'written');
    },
    async prerestore(w, a) {
      w.set('mp.settings', '{broken'); // a malformed group key: Reset takes a prerestore first
      await settle(0);
      assert.equal((await finish(a.store.resetGroup('mp.settings'))).status, 'written');
    },
    async foreign(w, a) {
      const list = JSON.stringify([item(`t_old${++n}`)]);
      w.set('hw.tasks', list); // no seal: an old tab
      await settle(1000);
      assert.equal(a.store.tasks().raw, list);
    },
  };
  const three = (kind) => [rawBackup(kind, at(6)), rawBackup(kind, at(5)), rawBackup(kind, at(4))];

  for (const [kind, act] of Object.entries(ACTIONS)) {
    both(`a fourth ${kind}: taken in both; the oldest goes only in a current tab, and the next one there catches up`, async ({ outdated, flag }) => {
      const old = three(kind);
      const { w, a } = await setup({ backups: old });
      flag(a);
      const from = w.fake.log.length;
      await act(w, a);
      const now = kindKeys(w, kind);
      assert.equal(now.length, outdated ? 4 : 3);
      assert.equal(now.some((k) => !old.some((r) => r.id === k)), true, 'the new one is there');
      assert.deepEqual(changes(w, from).filter((s) => s.startsWith('delete b_') && !s.startsWith('delete b_shadow_')), outdated ? [] : [`delete ${old[0].id}`]);
      await finish(a.store.close(), 6000);
      const b = boot(w, 'B');
      await finish(b.store.load(), 400);
      await finish(b.store.idle(), 400);
      await act(w, b);
      assert.equal(kindKeys(w, kind).length, 3);
      assert.equal(kindKeys(w, kind).includes(old[0].id), false);
    });
  }

  both('the flag comes while a fourth preimport\'s retention lists', async ({ outdated, flag }) => {
    const { w, a } = await setup({ backups: three('preimport') });
    let put = false;
    w.fake.onRequest = (r) => {
      if (is(r, 'put', 'b_preimport_')) put = true;
      else if (put && r.op === 'getAllKeys') flag(a);
    };
    await ACTIONS.preimport(w, a);
    assert.equal(kindKeys(w, 'preimport').length, outdated ? 4 : 3);
  });

  both('the flag comes between two doomed records: the second stays and nothing is unprotected', async ({ outdated, flag }) => {
    const old = [rawBackup('preimport', at(8), { fileIds: [HELD] }), rawBackup('preimport', at(7)), ...three('preimport')];
    const { w, a } = await setup({ backups: old });
    assert.deepEqual(guarded(w), [HELD]);
    w.fake.onRequest = (r) => { if (is(r, 'delete', old[0].id)) flag(a); };
    await ACTIONS.preimport(w, a);
    const left = kindKeys(w, 'preimport');
    assert.equal(left.includes(old[0].id), false, 'the removal that ran is finished');
    assert.equal(left.includes(old[1].id), outdated);
    assert.equal(left.length, outdated ? 5 : 3);
    assert.deepEqual(guarded(w), outdated ? [HELD] : []);
  });

  test('createBackup in an outdated tab reports a noop retention for every kind but the shadow', async () => {
    const { a } = await setup();
    const retention = async (kind, outdated) => (await finish(inLock(a, (held, env) => createBackup(held, env, { kind, app: '1.3.0', build: 'build-1' }), { outdated: () => outdated }))).retention;
    for (const kind of ['prerelease', 'daily', 'preimport', 'prerestore', 'foreign']) {
      assert.deepEqual(await retention(kind, true), { status: 'noop', rolledOff: [], queued: [], protect: null }, kind);
      assert.notEqual((await retention(kind, false)).protect, null, kind);
    }
    assert.equal((await retention('shadow', true)).status, 'written');
  });

  test('applyRetention of every kind in an outdated tab: only the older shadow goes', async () => {
    const { w, a } = await setup();
    const more = [rawBackup('daily', at(9)), ...three('daily'), rawBackup('shadow', at(2))];
    await finish(inLock(a, async (held, env) => {
      for (const { addedAt, ...r } of more) await env.files.putBackup(r);
      const r = await applyRetention(held, env);
      assert.deepEqual(r.rolledOff, [more.at(-1).id]);
      assert.equal(r.status, 'written');
    }, { outdated: () => true }));
    assert.equal(kindKeys(w, 'daily').length, 4);
    const r = await finish(inLock(a, (held, env) => applyRetention(held, env)));
    assert.deepEqual(r.rolledOff, [more[0].id]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the user\'s own work goes on, and unprotects nothing', () => {
  both('two edits: written and sealed, each shadow replaces the one before, a released icon is queued', async ({ outdated, flag }) => {
    const list = JSON.stringify([item('t_a', { iconId: 'f_icon' }), item('t_b')]);
    const { w, a } = await setup({ initial: sealedLocal(list), files: ['f_icon'], backups: [rawBackup('daily', at(1))] });
    assert.deepEqual(guarded(w), ['f_icon'], 'the load\'s shadow holds it');
    flag(a);
    const from = w.fake.log.length;
    for (const patch of [{ iconId: null }, { title: 'second' }]) {
      const before = kindKeys(w, 'shadow');
      assert.equal(before.length, 1);
      assert.equal((await finish(a.store.updateItem('t_a', patch))).status, 'written');
      await settle(SHADOW_DEBOUNCE_MS + 100);
      await finish(a.store.idle(), 400);
      const after = kindKeys(w, 'shadow');
      assert.equal(after.length, 1);
      assert.notDeepEqual(after, before);
    }
    const stored = JSON.parse(w.read('hw.tasks'))[0];
    assert.deepEqual([stored.iconId, stored.title], [null, 'second']);
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    assert.ok(queued(w).includes('f_icon'));
    assert.equal(changes(w, from).filter((s) => s.startsWith('delete ')).every((s) => s.startsWith('delete b_shadow_')), true);
    assert.deepEqual(guarded(w), outdated ? ['f_icon'] : []);
  });

  both('Clean up unused files (v1.7.3): the look and the press are refused, and nothing is written', async ({ outdated, flag }) => {
    const look = JSON.stringify({ scannedAt: NOW - 2 * DAY, bytes: 7, ids: [LOOSE] });
    for (const call of [(s) => s.findUnusedFiles(), (s) => s.deleteUnusedFiles(NOW - 2 * DAY)]) {
      const { w, a } = await setup({ files: [LOOSE], after: { 'mp.cleanupCandidates': look } });
      flag(a);
      const r = await finish(call(a.store));
      assert.deepEqual([r.status, r.reason], outdated ? ['refused', 'outdated'] : ['written', undefined]);
      if (outdated) assert.deepEqual([w.read('mp.cleanupCandidates'), w.read('mp.pendingDeletes')], [look, null]);
      assert.equal((await finish(a.store.cleanupInfo())).reason, outdated ? 'outdated' : null);
    }
  });

  both('Delete a backup: deleted, its ids queued', async ({ outdated, flag }) => {
    const backup = rawBackup('daily', at(1), { fileIds: [HELD] });
    const { w, a } = await setup({ backups: [backup], files: [HELD] });
    flag(a);
    const r = await finish(a.store.deleteBackup(backup.id));
    assert.equal(r.status, 'deleted');
    assert.deepEqual(kindKeys(w, 'daily'), []);
    assert.deepEqual(queued(w), [HELD]);
    assert.deepEqual(guarded(w), outdated ? [HELD] : []);
  });

  test('removeBackups itself has no gate: it is what Delete a backup uses', async () => {
    const backup = rawBackup('daily', at(1));
    const { w, a } = await setup({ backups: [backup] });
    const r = await finish(inLock(a, (held, env) => removeBackups(held, env, [backup.id]), { outdated: () => true }));
    assert.deepEqual(r.removed, [backup.id]);
    assert.deepEqual(kindKeys(w, 'daily'), []);
  });

  both('removing an icon tile: removed and queued', async ({ outdated, flag }) => {
    const { w, a } = await setup({
      files: [TILE], after: { 'mp.tiles': JSON.stringify({ icons: [TILE] }), 'mp.protectedFiles': JSON.stringify([TILE]) },
    });
    flag(a);
    assert.equal((await finish(removeIconTile(a.store, TILE))).status, 'written');
    assert.deepEqual(JSON.parse(w.read('mp.tiles')).icons, []);
    assert.deepEqual(queued(w), [TILE]);
    assert.deepEqual(guarded(w), outdated ? [TILE] : []);
  });

  both('a hold whose write failed', async ({ outdated, flag }) => {
    const { w, a } = await setup({ files: [TILE], after: { 'mp.protectedFiles': JSON.stringify([LOOSE]) } });
    flag(a);
    w.origin.failWrites((e) => e.key === 'mp.tiles');
    assert.equal((await finish(saveIconTile(a.store, { id: TILE }))).status, 'failed');
    assert.equal(w.read('mp.tiles'), null);
    assert.deepEqual(guarded(w), outdated ? [LOOSE, TILE] : []);
  });
});
