// tests/unit/core-store-move.test.js (v1.2.4, part 2, brief items 7 to 11): what v1.2.4 adds to src/core/store.js, over v1.2.1's fakes with the
// real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer: `updateItem`'s `after`, `moveInlineItem` (the move's one
// write, the guard's exception reachable only through it, the no-deadline wait), `run`'s `wait`, `hw.schema` read again in the lock,
// `trackInlineMove` and `moving`, `listBackups` and `deleteBackup` (allowed in read-only mode but 'schema-newer'), `noteBackupFailure`.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the guard's exception applied for every
// mutation (the `mutateTasks` case); `moveInlineItem` stamping `updatedAt`; the background wait keeping the 20 s deadline (the 25 s case);
// `run` ignoring `wait`; `moving` never set by `trackInlineMove`; `deleteBackup` gated like `resetGroup` (the 'first-load' case); the patch found
// by index (the inserted-item case); the in-lock schema check removed (case (a)), or run only in `runLoadSequence` (case (c)); `moveInlineItem`
// resolving the pipeline's failure after its own write landed (the publish-rejects-after-close case: every id in `unused`); `updateItem`'s
// `after` taken from `before`; a backup failure noted on every call (not once).
// Fix loop 1 (C4-4): `dropWaitNotice` left out of `endWaiter`, and the `readFailed` branch left out of `runInLock` or of `resetInLock`.
// v1.5.2 (item 1, `rescheduleItem`): the whole view patched over the item (`{ ...itemView(item), due }`); `updateItem`'s first-match used (no
// repeated check); the `from` check left out; `noop` checked after `date-changed`; `itemView` replaced by the raw `item.due`; the inline check
// after the repeated one; `from` not validated.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import { sealOf, sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY, createLocks, withTasksLock } from '../../src/core/adapters.js';
import { casPatch } from '../../src/core/inline.js';
import { BUSY_AFTER_MS, LOCK_WAIT_MS, SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';
import { parseJSON } from '../../src/core/schema.js';

const NOW = 1_800_000_000_000;
const DAY = 24 * 3_600_000;

const stores = [];
const holds = [];
beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: NOW }));
afterEach(async () => {
  // a failed test must not leave the process-wide lock held for the next one
  for (const release of holds.splice(0)) release();
  const closes = stores.splice(0).map((s) => s.close());
  try {
    await finish(Promise.all(closes), 120000);
  } catch {
    // nothing more to wait for
  }
  mock.timers.reset();
});

function tabOf(w, label, opts) {
  const t = w.tab(label, opts);
  stores.push(t.store);
  return t;
}

async function openTab(w, label = 'A', opts, hooks) {
  const t = tabOf(w, label, opts);
  await finish(t.store.load(hooks), 400);
  await t.store.idle();
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const L0 = listOf(item('t_a', { title: 'a' }), item('t_b', { title: 'b' }));
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'tests', 'fixtures', name), 'utf8'));
const INL = fixture('v1-classic-legacy-inline.json').local['hw.tasks'];
const INL_RAW = JSON.stringify(INL);
const nonShadow = (w) => w.backupKeys().filter((k) => !k.startsWith('b_shadow_'));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const noticeIds = (st) => st.notices.map((n) => n.id);
const readJSON = (w, key) => JSON.parse(w.read(key));
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));
const sealedWrite = (w, raw) => {
  w.origin.write('hw.tasksSeal', sealOf(raw));
  w.origin.write('hw.tasks', raw);
};

/** Hold the `mp.tasks` lock until `release()` (it writes nothing, so it publishes nothing). */
function holdLock() {
  let release;
  const gate = new Promise((r) => { release = r; });
  const held = withTasksLock(() => gate);
  holds.push(release);
  return { release, held };
}

/** The job of `t_inline001`: its icon and both attachments, with written-out ids. */
function jobOf1(target = INL[0], { skipSecond = false, changedSecond = false } = {}) {
  const att = target.attachments;
  const attachments = [
    { dataURL: att[0].dataURL, ref: { id: 'f_note1', name: 'note.txt', type: 'text/plain' } },
  ];
  if (!skipSecond) {
    attachments.push({ dataURL: changedSecond ? 'data:text/plain;base64,Y2hhbmdlZA==' : att[1].dataURL, ref: { id: 'f_second1', name: 'second.txt', type: 'text/plain' } });
  }
  return { item: parseJSON(JSON.stringify(target)), icon: { dataURL: target.iconDataURL, id: 'f_icon1' }, attachments };
}
const IDS1 = ['f_icon1', 'f_note1', 'f_second1'];
/** `t_inline001` as the full move leaves it: references only, the three legacy icon keys gone. */
function moved1() {
  const { iconDataURL, iconName, iconType, ...rest } = INL[0];
  return {
    ...rest,
    iconId: 'f_icon1',
    attachments: [{ id: 'f_note1', name: 'note.txt', type: 'text/plain' }, { id: 'f_second1', name: 'second.txt', type: 'text/plain' }],
  };
}

describe('updateItem: the result carries `after` beside `before` (item 7)', () => {
  const L = listOf(
    item('t_a', { title: 'a', due: '2026-12-20', dueTime: '10:00' }),
    (({ color, ...rest }) => rest)(item('t_nocolor', { title: 'n' })),
  );

  test('a title change: after.values has the written title and the stamp, after.absent is empty', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'x' }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.before, { values: { title: 'a', updatedAt: 1_799_000_000_000 }, absent: [] });
    assert.deepEqual(r.after, { values: { title: 'x', updatedAt: NOW }, absent: [] });
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'x');
  });

  test('a removed field is in after.absent, and the stamp with it', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', {}, { remove: ['dueTime'] }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.before.values, { dueTime: '10:00', updatedAt: 1_799_000_000_000 });
    assert.deepEqual(r.after, { values: { updatedAt: NOW }, absent: ['dueTime'] });
    assert.equal(Object.hasOwn(readJSON(w, 'hw.tasks')[0], 'dueTime'), false);
  });

  test('completing stamps completedAt: both appear in after.values; a field the item lacked is in before.absent and after.values', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_nocolor', { completed: true, color: '#abcdef' }));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.before.absent, ['color']);
    assert.deepEqual(r.after, { values: { completed: true, color: '#abcdef', updatedAt: NOW, completedAt: NOW }, absent: [] });
    // the names `after` covers are the names `before` covers
    assert.deepEqual([...Object.keys(r.after.values), ...r.after.absent].sort(), [...Object.keys(r.before.values), ...r.before.absent].sort());
  });

  test('an update that changes nothing is a noop with no before and no after', async () => {
    const w = storeWorld({ initial: sealedLocal(L) });
    const a = await openTab(w);
    const r = await finish(a.store.updateItem('t_a', { title: 'a' }));
    assert.equal(r.status, 'noop');
    assert.equal(r.after, undefined);
  });
});

describe('moveInlineItem (item 8)', () => {
  test('a job moves the item: seal first, then the list; used is every id; nothing is stamped; the shadow follows; mp.lockGen moves', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const baseline = storeWrites(w).length;
    const gen = w.read(LOCK_GEN_KEY);
    assert.equal(a.store.state().inline.count, 2);
    const r = await finish(a.store.moveInlineItem(jobOf1()));
    assert.equal(r.status, 'written');
    assert.equal(r.id, 't_inline001');
    assert.deepEqual([r.used, r.unused], [IDS1, []]);
    assert.deepEqual(storeWrites(w).slice(baseline).map((e) => e.key), ['hw.tasksSeal', 'hw.tasks']);
    const stored = readJSON(w, 'hw.tasks');
    assert.deepEqual(stored[0], moved1());
    assert.equal(Object.hasOwn(stored[0], 'updatedAt'), false, 'the move is not a content change');
    assert.equal(JSON.stringify(stored[1]), JSON.stringify(INL[1]));
    assert.equal(JSON.stringify(stored[2]), JSON.stringify(INL[2]));
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
    assert.notEqual(w.read(LOCK_GEN_KEY), gen, 'a hold that wrote ends with the counter moved');
    assert.equal(a.store.state().inline.count, 1, 't_inline002 is still inline');
    assert.equal(a.store.tasks().raw, w.read('hw.tasks'));
    const shadowsBefore = shadowKeys(w).length;
    await settle(SHADOW_DEBOUNCE_MS + 500);
    await a.store.idle();
    const newest = shadowKeys(w).at(-1);
    assert.ok(shadowKeys(w).length >= 1 && shadowsBefore >= 1);
    assert.equal((await w.blobKeys(newest))['hw.tasks'], w.read('hw.tasks'), 'the scheduled shadow holds the moved list');
  });

  test('a partial match: the entries the job does not name stay inline and untouched; unused is the job entry that matched nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const r = await finish(a.store.moveInlineItem(jobOf1(INL[0], { changedSecond: true })));
    assert.equal(r.status, 'written');
    assert.deepEqual([r.used, r.unused], [['f_icon1', 'f_note1'], ['f_second1']]);
    const t = readJSON(w, 'hw.tasks')[0];
    assert.equal(t.iconId, 'f_icon1');
    assert.deepEqual(t.attachments[0], { id: 'f_note1', name: 'note.txt', type: 'text/plain' });
    assert.deepEqual(t.attachments[1], INL[0].attachments[1], 'the unmatched entry is byte for byte');
    assert.equal(a.store.state().inline.count, 2, 'the item still holds inline data');
  });

  test('a job that names only the second attachment leaves the icon and the first entry inline', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const job = { item: parseJSON(JSON.stringify(INL[0])), icon: null, attachments: [{ dataURL: INL[0].attachments[1].dataURL, ref: { id: 'f_second1', name: 'second.txt', type: 'text/plain' } }] };
    const r = await finish(a.store.moveInlineItem(job));
    assert.deepEqual([r.status, r.used, r.unused], ['written', ['f_second1'], []]);
    const t = readJSON(w, 'hw.tasks')[0];
    assert.equal(t.iconDataURL, INL[0].iconDataURL);
    assert.deepEqual(t.attachments[0], INL[0].attachments[0]);
    assert.deepEqual(t.attachments[1], { id: 'f_second1', name: 'second.txt', type: 'text/plain' });
  });

  test('a lost compare-and-swap is a noop with every id unused, and nothing is written', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const other = JSON.stringify([moved1(), INL[1], INL[2]]);
    sealedWrite(w, other); // another tab moved the item first
    const baseline = storeWrites(w).length;
    const r = await finish(a.store.moveInlineItem(jobOf1()));
    assert.deepEqual([r.status, r.used, r.unused], ['noop', [], IDS1]);
    assert.equal(storeWrites(w).length, baseline);
    assert.equal(w.read('hw.tasks'), other);
  });

  test('a target that is gone is missing, every id unused', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const del = await finish(a.store.deleteItems(['t_inline001'], { confirmedInline: ['t_inline001'] }));
    assert.equal(del.status, 'written');
    const before = w.read('hw.tasks');
    const r = await finish(a.store.moveInlineItem(jobOf1()));
    assert.deepEqual([r.status, r.used, r.unused], ['missing', [], IDS1]);
    assert.equal(w.read('hw.tasks'), before);
  });

  test('refusals carry every id in unused: not-loaded, closed, read-only, foreign-pending', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = tabOf(w, 'A');
    const early = await finish(a.store.moveInlineItem(jobOf1()));
    assert.deepEqual([early.status, early.reason, early.used, early.unused], ['refused', 'not-loaded', [], IDS1]);
    await finish(a.store.load(), 400);
    await a.store.idle();
    await a.store.close();
    const closed = await finish(a.store.moveInlineItem(jobOf1()));
    assert.deepEqual([closed.status, closed.reason, closed.used, closed.unused], ['refused', 'closed', [], IDS1]);

    const w2 = storeWorld({ initial: sealedLocal(INL) });
    const b = await openTab(w2, 'B', undefined, { backups: async () => ({ ok: false }) });
    assert.deepEqual([b.store.state().phase, b.store.state().readOnly], ['read-only', 'first-load']);
    const ro = await finish(b.store.moveInlineItem(jobOf1()));
    assert.deepEqual([ro.status, ro.reason, ro.why, ro.used, ro.unused], ['refused', 'read-only', 'first-load', [], IDS1]);
    assert.equal(w2.read('hw.tasks'), INL_RAW);

    const w3 = storeWorld({ initial: sealedLocal(L0), files: ['f_old'] });
    const c = await openTab(w3, 'C');
    w3.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w3.origin.write('hw.tasks', listOf(item('t_a', { title: 'old' }))); // an old tab's write, and no room for its backup
    await settle(400);
    assert.ok(c.store.state().pendingForeign !== null);
    const fp = await finish(c.store.moveInlineItem(jobOf1()));
    assert.deepEqual([fp.status, fp.reason, fp.used, fp.unused], ['refused', 'foreign-pending', [], IDS1]);
  });

  test('the same replacement through mutateTasks and through run\'s tx.patchTasks is still refused inline', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const baseline = storeWrites(w).length;
    const replace = (list) => {
      list[0] = casPatch(list[0], jobOf1());
      return list;
    };
    const viaMutate = await finish(a.store.mutateTasks(replace));
    assert.deepEqual([viaMutate.status, viaMutate.reason, viaMutate.ids], ['refused', 'inline', ['t_inline001']]);
    const viaRun = await finish(a.store.run('move', (tx) => tx.patchTasks(replace)));
    assert.deepEqual([viaRun.status, viaRun.reason, viaRun.ids], ['refused', 'inline', ['t_inline001']]);
    assert.equal(w.read('hw.tasks'), INL_RAW);
    assert.equal(storeWrites(w).length, baseline);
  });

  test('another tab inserted an item before the target: the target is patched, the inserted item is byte for byte', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const inserted = item('t_inserted', { title: 'new from B' });
    const withInserted = [inserted, ...INL];
    sealedWrite(w, JSON.stringify(withInserted)); // the job's read is from before this write
    const r = await finish(a.store.moveInlineItem(jobOf1()));
    assert.equal(r.status, 'written');
    const stored = readJSON(w, 'hw.tasks');
    assert.equal(JSON.stringify(stored[0]), JSON.stringify(inserted));
    assert.deepEqual(stored[1], moved1());
    assert.equal(JSON.stringify(stored[2]), JSON.stringify(INL[1]));
  });

  test('an item with no id is found by its JSON, written with a t_ id appended last, and the result names it', async () => {
    const noId = { title: 'no id', due: '', description: '', attachments: [{ name: 'n.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,aGk=' }], completed: false, createdAt: 1_757_450_000_000 };
    const w = storeWorld({ initial: sealedLocal([noId, item('t_plain')]) });
    const a = await openTab(w);
    const job = { item: parseJSON(JSON.stringify(noId)), icon: null, attachments: [{ dataURL: noId.attachments[0].dataURL, ref: { id: 'f_noid1', name: 'n.txt', type: 'text/plain' } }] };
    const r = await finish(a.store.moveInlineItem(job));
    assert.equal(r.status, 'written');
    assert.match(r.id, /^t_[a-z0-9]{12}$/);
    const stored = readJSON(w, 'hw.tasks')[0];
    assert.equal(stored.id, r.id);
    assert.equal(Object.keys(stored).at(-1), 'id', 'appended last, as classic\'s patchTaskItem does');
    assert.deepEqual(stored.attachments, [{ id: 'f_noid1', name: 'n.txt', type: 'text/plain' }]);
  });

  test('arguments: a job that names no file, a bad file id, a missing or non-object item are TypeErrors that name moveInlineItem', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const target = parseJSON(JSON.stringify(INL[0]));
    for (const bad of [
      { item: target, icon: null, attachments: [] },
      { item: target, icon: { dataURL: 'x', id: 'not-a-file-id' }, attachments: [] },
      { icon: null, attachments: [{ dataURL: 'x', ref: { id: 'f_a1', name: 'n', type: 't' } }] },
      { item: 'text', icon: null, attachments: [{ dataURL: 'x', ref: { id: 'f_a1', name: 'n', type: 't' } }] },
      { item: target, icon: null, attachments: [{ dataURL: 'x', ref: { id: 'f_a1', name: 'n', type: 't' } }, { dataURL: 'y', ref: { id: 'f_a1', name: 'n', type: 't' } }] },
      null,
      'job',
    ]) {
      await assert.rejects(a.store.moveInlineItem(bad), (err) => err instanceof TypeError && /^moveInlineItem: /.test(err.message));
    }
    assert.equal(w.read('hw.tasks'), INL_RAW);
  });

  test('with the lock held for 25 s the call still waits: no busy, the lock-wait notice at 20 s and gone at the grant, then the write lands', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const baseline = storeWrites(w).length;
    const { release, held } = holdLock();
    await settle(0);
    let done = false;
    const p = a.store.moveInlineItem(jobOf1());
    p.then(() => { done = true; }, () => { done = true; });
    await settle(BUSY_AFTER_MS + 100);
    assert.equal(a.store.state().busy, false);
    await settle(LOCK_WAIT_MS - BUSY_AFTER_MS - 101);
    assert.equal(noticeIds(a.store.state()).includes('lock-wait'), false);
    await settle(1);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'lock-wait') }, { id: 'lock-wait', kind: 'lock-wait', since: NOW + LOCK_WAIT_MS });
    await settle(5000);
    assert.equal(done, false, 'no deadline: still waiting at 25 s');
    assert.equal(a.store.state().busy, false);
    assert.equal(storeWrites(w).length, baseline);
    release();
    await finish(held);
    const r = await finish(p);
    assert.equal(r.status, 'written');
    assert.equal(noticeIds(a.store.state()).includes('lock-wait'), false, 'removed at the grant');
    assert.equal(a.store.state().busy, false);
    assert.deepEqual(readJSON(w, 'hw.tasks')[0], moved1());
  });

  test('close() during the wait: failed closed, every id unused, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const baseline = storeWrites(w).length;
    const { release, held } = holdLock();
    await settle(0);
    const p = a.store.moveInlineItem(jobOf1());
    await settle(3000);
    const closing = a.store.close();
    const r = await finish(p);
    assert.deepEqual([r.status, r.cause, r.used, r.unused], ['failed', 'closed', [], IDS1]);
    release();
    await finish(held);
    await finish(closing);
    assert.equal(storeWrites(w).length, baseline);
    assert.equal(w.read('hw.tasks'), INL_RAW);
  });

  test('a write that landed is reported written even when the pipeline ends in a failure after close(): used and unused come from the write', async () => {
    // A locks helper over the real one whose receipt request closes the store and rejects, and whose `mp.tasks` request then rejects too (the
    // lock's publish failing after `close()`): the pipeline turns that into failed / 'closed', and the move still reports its landed write.
    const real = createLocks();
    let closer = null;
    let closedByReceipt = false;
    const stub = {
      kind: 'web',
      query: () => real.query(),
      request(name, options, fn) {
        if (name.startsWith('mp.tasks.gen:')) {
          closedByReceipt = true;
          closer();
          return Promise.reject(new Error('receipt refused'));
        }
        return real.request(name, options, fn).then((value) => {
          if (closedByReceipt) throw new Error('publish failed');
          return value;
        });
      },
    };
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w, 'A', { locks: stub });
    closer = () => { a.store.close(); };
    const r = await finish(a.store.moveInlineItem(jobOf1(INL[0], { changedSecond: true })));
    assert.equal(closedByReceipt, true, 'the stub saw the receipt request');
    assert.deepEqual([r.status, r.used, r.unused], ['written', ['f_icon1', 'f_note1'], ['f_second1']]);
    assert.equal(readJSON(w, 'hw.tasks')[0].iconId, 'f_icon1', 'the write landed');
  });
});

describe('run\'s wait option (item 8)', () => {
  test('wait: background behind a lock held for 25 s: no busy, the lock-wait notice at 20 s and gone at the grant, fn runs; without it the same hold fails lock-wait', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const { release, held } = holdLock();
    await settle(0);
    let ran = 0;
    const p = a.store.run('wait', async () => { ran++; return 'ran'; }, { wait: 'background' });
    const q = a.store.run('deadline', async () => { ran++; return 'ran'; });
    await settle(LOCK_WAIT_MS - 1);
    assert.equal(a.store.state().busy, true, 'the deadline call shows busy');
    await settle(1);
    const lost = await finish(q);
    assert.deepEqual([lost.status, lost.cause], ['failed', 'lock-wait']);
    assert.equal(a.store.state().busy, false);
    assert.ok(noticeIds(a.store.state()).includes('lock-wait'));
    await settle(5000);
    assert.equal(ran, 0);
    release();
    await finish(held);
    assert.equal(await finish(p), 'ran');
    assert.equal(ran, 1);
    assert.equal(noticeIds(a.store.state()).includes('lock-wait'), false);
  });

  test('a background run never shows busy while it waits', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const { release, held } = holdLock();
    await settle(0);
    const p = a.store.run('wait', async () => 'ok', { wait: 'background' });
    await settle(BUSY_AFTER_MS * 4);
    assert.equal(a.store.state().busy, false);
    release();
    await finish(held);
    assert.equal(await finish(p), 'ok');
  });

  test('wait: soon is a TypeError that names run', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    await assert.rejects(a.store.run('x', async () => 1, { wait: 'soon' }), (err) => err instanceof TypeError && /^run: /.test(err.message));
  });
});

describe('hw.schema is read again in the lock (item 11)', () => {
  const hooksOf = (calls) => ({
    backups: async () => { calls.push('backups'); return { ok: true, failures: [] }; },
    migrate: async () => { calls.push('migrate'); return { ok: true }; },
  });

  test('(a) another tab writes hw.schema 3 while the load waits for the lock: no hook, read-only schema-newer, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const calls = [];
    const { release, held } = holdLock();
    const a = tabOf(w, 'A');
    const p = a.store.load(hooksOf(calls));
    await settle(300);
    w.origin.write('hw.schema', '3');
    release();
    await finish(held);
    const st = await finish(p, 400);
    assert.deepEqual(calls, []);
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'schema-newer']);
    assert.equal(w.read('hw.schema'), '3');
    assert.deepEqual(w.backupKeys(), []);
    assert.deepEqual(storeWrites(w), []);
    assert.equal(w.read(LOCK_GEN_KEY), null, 'a hold that wrote nothing moved no counter');
    assert.equal(w.read('hw.tasks'), L0);
    assert.equal(w.read('hw.tasksSeal'), sealOf(L0));
  });

  test('(a2) the same with no hooks at all: the load still writes nothing over a newer schema', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const { release, held } = holdLock();
    const a = tabOf(w, 'A');
    const p = a.store.load();
    await settle(300);
    w.origin.write('hw.schema', '3');
    release();
    await finish(held);
    const st = await finish(p, 400);
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'schema-newer']);
    assert.deepEqual(storeWrites(w), []);
    assert.deepEqual(w.backupKeys(), []);
  });

  test('(b) a store that loaded unreadable and gets a readable list with hw.schema 3: the rest of the load calls no hook and ends schema-newer', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json' } });
    const calls = [];
    const a = await openTab(w, 'A', undefined, hooksOf(calls));
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'unreadable']);
    w.origin.write('hw.schema', '3');
    sealedWrite(w, L0);
    await settle(1500);
    await a.store.idle();
    assert.deepEqual(calls, []);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'schema-newer']);
    assert.deepEqual(storeWrites(w), []);
    assert.deepEqual(w.backupKeys(), []);
    assert.equal(w.read('hw.schema'), '3');
  });

  test('(c) on an unreadable store after hw.schema 3 was written, run(allowUnreadable) is refused read-only schema-newer, no hook, nothing written', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json' } });
    const calls = [];
    const a = await openTab(w, 'A', undefined, hooksOf(calls));
    w.origin.write('hw.schema', '3');
    let ran = false;
    const r = await finish(a.store.run('fix', async () => { ran = true; }, { allowUnreadable: true }));
    assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'schema-newer']);
    assert.equal(ran, false);
    assert.deepEqual(calls, []);
    assert.deepEqual(a.store.state().readOnly, 'schema-newer');
    assert.deepEqual(storeWrites(w), []);
    assert.deepEqual(w.backupKeys(), []);
  });

  test('(c) and resetGroup on an unreadable store after hw.schema 3: refused read-only schema-newer, no hook, no prerestore backup, nothing written', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json', 'mp.settings': '{bad' } });
    const calls = [];
    const a = await openTab(w, 'A', undefined, hooksOf(calls));
    w.origin.write('hw.schema', '3');
    const r = await finish(a.store.resetGroup('mp.settings'));
    assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'schema-newer']);
    assert.deepEqual(calls, []);
    assert.equal(w.read('mp.settings'), '{bad');
    assert.deepEqual(w.backupKeys(), []);
    assert.deepEqual(storeWrites(w), []);
  });

  test('hw.schema 2, empty and absent are not newer: the hooks run as before', async () => {
    for (const schema of [null, '', '2']) {
      const w = storeWorld({ initial: { ...sealedLocal(L0), ...(schema === null ? {} : { 'hw.schema': schema }) } });
      const calls = [];
      const a = await openTab(w, `S${String(schema)}`, undefined, hooksOf(calls));
      assert.deepEqual(calls, ['backups', 'migrate'], `schema ${String(schema)}`);
      assert.equal(a.store.state().phase, 'ready');
    }
  });

  test('a read of hw.schema that throws: the load ends read-only unreadable, no hook', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const calls = [];
    let armed = false;
    const t = tabOf(w, 'A', {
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
    const { release, held } = holdLock();
    const p = t.store.load(hooksOf(calls));
    await settle(300);
    armed = true;
    release();
    await finish(held);
    const st = await finish(p, 400);
    assert.deepEqual(calls, []);
    assert.deepEqual([st.phase, st.readOnly], ['read-only', 'unreadable']);
    assert.deepEqual(storeWrites(w), []);
  });
});

describe('trackInlineMove and the inline state\'s moving (item 9)', () => {
  test('moving is true while the promise is pending and false after, in the state and the notice; pending counts it as background', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    assert.equal(a.store.state().inline.moving, false);
    let resolve;
    const p = new Promise((r) => { resolve = r; });
    const seen = [];
    a.store.on('state', (st) => seen.push(st.inline.moving));
    assert.equal(a.store.trackInlineMove(p), p);
    assert.equal(a.store.state().inline.moving, true);
    assert.equal(a.store.state().notices.find((n) => n.id === 'inline').moving, true);
    assert.equal(a.store.pending().background, 1);
    resolve();
    await finish(p);
    await a.store.idle();
    assert.equal(a.store.state().inline.moving, false);
    assert.equal(a.store.state().notices.find((n) => n.id === 'inline').moving, false);
    assert.equal(a.store.pending().background, 0);
    assert.deepEqual(seen.slice(0, 1), [true]);
  });

  test('a rejected promise ends moving too, and the rejection is the caller\'s', async () => {
    const w = storeWorld({ initial: sealedLocal(INL) });
    const a = await openTab(w);
    const p = Promise.reject(new Error('move failed'));
    assert.equal(a.store.trackInlineMove(p), p);
    assert.equal(a.store.state().inline.moving, true);
    await assert.rejects(p, /move failed/);
    await settle(0);
    assert.equal(a.store.state().inline.moving, false);
  });

  test('two tracked moves: moving stays true until both have settled; with no inline item there is no notice but the state still says moving', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    let r1;
    let r2;
    const p1 = new Promise((r) => { r1 = r; });
    const p2 = new Promise((r) => { r2 = r; });
    a.store.trackInlineMove(p1);
    a.store.trackInlineMove(p2);
    assert.equal(a.store.state().inline.moving, true);
    assert.equal(noticeIds(a.store.state()).includes('inline'), false, 'count 0: no notice');
    r1();
    await finish(p1);
    assert.equal(a.store.state().inline.moving, true);
    r2();
    await finish(p2);
    assert.equal(a.store.state().inline.moving, false);
  });

  test('a non-promise is a TypeError that names trackInlineMove', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    for (const bad of [undefined, null, 5, {}, { then: 1 }]) {
      assert.throws(() => a.store.trackInlineMove(bad), (err) => err instanceof TypeError && /^trackInlineMove: /.test(err.message));
    }
    assert.equal(a.store.state().inline.moving, false);
  });
});

describe('listBackups and deleteBackup (item 10)', () => {
  const daily = rawBackup('daily', NOW - 2 * DAY, { keys: { 'hw.tasks': L0 }, fileIds: ['f_only'] });
  const older = rawBackup('daily', NOW - 3 * DAY, { keys: { 'hw.tasks': L0 } });
  const initial = { ...sealedLocal(L0), 'mp.protectedFiles': JSON.stringify(['f_only']) };

  test('a store read-only first-load lists the backups and deletes one: its only-held file id is queued and the protected set recomputed', async () => {
    const w = storeWorld({ initial, files: ['f_only'], backups: [daily, older] });
    const a = await openTab(w, 'A', undefined, { backups: async () => ({ ok: false }) });
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'first-load']);
    const listing = await finish(a.store.listBackups());
    assert.equal(listing.complete, true);
    assert.deepEqual(listing.backups.map((b) => b.id), ['b_daily_' + (NOW - 2 * DAY), 'b_daily_' + (NOW - 3 * DAY)]);
    const r = await finish(a.store.deleteBackup('b_daily_' + (NOW - 2 * DAY)));
    assert.equal(r.status, 'deleted');
    assert.deepEqual(w.backupKeys(), ['b_daily_' + (NOW - 3 * DAY)]);
    assert.deepEqual(w.queue().map((e) => e.id), ['f_only']);
    assert.deepEqual(readJSON(w, 'mp.protectedFiles'), [], 'recomputed without the backup that held it');
    assert.deepEqual((await finish(a.store.listBackups())).backups.map((b) => b.id), ['b_daily_' + (NOW - 3 * DAY)]);
    assert.equal(w.read('hw.tasks'), L0, 'no task key was written');
    assert.equal(w.writesOf('hw.tasks').length, 0);
  });

  test('a store read-only unreadable deletes a backup too', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json' }, backups: [daily, older] });
    const a = await openTab(w);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'unreadable']);
    const r = await finish(a.store.deleteBackup('b_daily_' + (NOW - 3 * DAY)));
    assert.equal(r.status, 'deleted');
    assert.deepEqual(w.backupKeys(), ['b_daily_' + (NOW - 2 * DAY)]);
    assert.equal(w.read('hw.tasks'), '{not json');
  });

  test('a store read-only schema-newer refuses the delete: the record stays', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.schema': '3' }, backups: [daily] });
    const a = await openTab(w);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'schema-newer']);
    const r = await finish(a.store.deleteBackup(daily.id));
    assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'schema-newer']);
    assert.deepEqual(w.backupKeys(), [daily.id]);
    assert.deepEqual(storeWrites(w), []);
    const listing = await finish(a.store.listBackups());
    assert.deepEqual(listing.backups.map((b) => b.id), [daily.id], 'listing stays possible');
  });

  test('D4-2: a ready store, then another tab stores hw.schema 3: deleteBackup is refused schema-newer, the record and mp.protectedFiles stay, the store is read-only', async () => {
    const w = storeWorld({ initial: { ...initial, 'hw.schema': '2' }, files: ['f_only'], backups: [daily, older] });
    const a = await openTab(w);
    assert.equal(a.store.state().phase, 'ready');
    const protectedBefore = w.read('mp.protectedFiles');
    const writesBefore = storeWrites(w).length;
    w.origin.write('hw.schema', '3');
    const r = await finish(a.store.deleteBackup(daily.id));
    assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'schema-newer']);
    assert.deepEqual(nonShadow(w), [daily.id, older.id].sort(), 'the record stays');
    assert.equal(w.read('mp.protectedFiles'), protectedBefore);
    assert.equal(w.read('mp.pendingDeletes'), null, 'nothing queued');
    assert.equal(storeWrites(w).length, writesBefore, 'this store wrote nothing');
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly], ['read-only', 'schema-newer']);
  });

  test('D4-2: a hw.schema read that throws in the lock is failed unavailable and deletes nothing', async () => {
    const w = storeWorld({ initial: { ...initial, 'hw.schema': '2' }, files: ['f_only'], backups: [daily, older] });
    let armed = false;
    const a = await openTab(w, 'A', {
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
    armed = true;
    const r = await finish(a.store.deleteBackup(daily.id));
    assert.deepEqual([r.status, r.cause], ['failed', 'unavailable']);
    assert.deepEqual(nonShadow(w), [daily.id, older.id].sort());
    assert.equal(w.read('mp.pendingDeletes'), null);
  });

  test('a ready store deletes; a store whose file store is unavailable refuses files and lists nothing; before the load it refuses not-loaded', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), backups: [daily] });
    const a = tabOf(w, 'A');
    const early = await finish(a.store.deleteBackup(daily.id));
    assert.deepEqual([early.status, early.reason], ['refused', 'not-loaded']);
    await finish(a.store.load(), 400);
    await a.store.idle();
    const r = await finish(a.store.deleteBackup(daily.id));
    assert.equal(r.status, 'deleted');
    const gone = await finish(a.store.deleteBackup(daily.id));
    assert.equal(gone.status, 'missing');

    const w2 = storeWorld({ initial: sealedLocal(L0), backups: [daily] });
    w2.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const b = await openTab(w2, 'B');
    const refused = await finish(b.store.deleteBackup(daily.id));
    assert.deepEqual([refused.status, refused.reason, refused.cause], ['refused', 'files', 'unavailable']);
    assert.deepEqual(await finish(b.store.listBackups()), { complete: false, backups: [], unreadable: [] });
  });

  test('a pending foreign question does not stop a delete (it reads no task list)', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), files: ['f_old'], backups: [daily] });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w.origin.write('hw.tasks', listOf(item('t_a', { title: 'old' })));
    await settle(400);
    assert.ok(a.store.state().pendingForeign !== null);
    w.fake.onRequest = undefined;
    const r = await finish(a.store.deleteBackup(daily.id));
    assert.equal(r.status, 'deleted');
  });

  test('a file id or a non-string is a TypeError that names deleteBackup', async () => {
    const w = storeWorld({ initial: sealedLocal(L0), files: ['f_only'] });
    const a = await openTab(w);
    for (const bad of ['f_only', '', 5, null, undefined, {}]) {
      await assert.rejects(a.store.deleteBackup(bad), (err) => err instanceof TypeError && /^deleteBackup: /.test(err.message));
    }
    assert.notEqual(w.record('f_only'), undefined);
  });
});

describe('noteBackupFailure and the once-per-load rule (item 11)', () => {
  test('a note shows backup-failed:daily once; a second note and a note after dismissNotice show nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    a.store.noteBackupFailure({ kind: 'daily', cause: 'full' });
    const n = a.store.state().notices.find((x) => x.id === 'backup-failed:daily');
    assert.deepEqual({ ...n }, { id: 'backup-failed:daily', kind: 'daily', cause: 'full' });
    a.store.noteBackupFailure({ kind: 'daily', cause: 'timeout' });
    assert.equal(a.store.state().notices.find((x) => x.id === 'backup-failed:daily').cause, 'full');
    a.store.dismissNotice('backup-failed:daily');
    a.store.noteBackupFailure({ kind: 'daily', cause: 'full' });
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:daily'), false);
    a.store.noteBackupFailure({ kind: 'prerelease', cause: 'unavailable' });
    assert.ok(noticeIds(a.store.state()).includes('backup-failed:prerelease'), 'each kind has its own once');
  });

  test('a bad kind or cause is a TypeError that names noteBackupFailure', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    for (const bad of [
      { kind: 'shadow', cause: 'full' }, { kind: 'pre2', cause: 'full' }, { kind: 5, cause: 'full' }, { kind: 'daily', cause: 'lock' },
      { kind: 'daily', cause: 'weird' }, { kind: 'daily' }, null, 'daily',
    ]) {
      assert.throws(() => a.store.noteBackupFailure(bad), (err) => err instanceof TypeError && /^noteBackupFailure: /.test(err.message));
    }
    assert.equal(a.store.state().notices.some((n) => n.kind === 'backup-failed'), false);
  });

  test('a hook\'s failures follow the same rule across a re-run of the hooks', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{not json' } });
    let runs = 0;
    const backups = async () => {
      runs++;
      return { ok: true, failures: [{ kind: 'prerelease', cause: 'full' }] };
    };
    const a = await openTab(w, 'A', undefined, { backups });
    assert.equal(runs, 0, 'the unreadable load has not run the hook');
    const r1 = await finish(a.store.run('first', async () => 'one', { allowUnreadable: true }));
    assert.equal(r1, 'one', 'the run went through the unreadable list: the hook ran in its lock');
    assert.equal(runs, 1);
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'backup-failed:prerelease') }, { id: 'backup-failed:prerelease', kind: 'prerelease', cause: 'full' });
    a.store.dismissNotice('backup-failed:prerelease');
    await finish(a.store.run('second', async () => 'two', { allowUnreadable: true }));
    assert.equal(runs, 2, 'the hook ran again');
    assert.equal(noticeIds(a.store.state()).includes('backup-failed:prerelease'), false, 'but its failure is not shown again');
  });
});

describe('fix loop 1 (C4-4): a wait that ends before its grant, and a hw.schema read that throws before a hook', () => {
  test('a background wait closed before the grant removes the lock-wait notice (and its fn never runs)', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const { release, held } = holdLock();
    await settle(0);
    let ran = 0;
    const p = a.store.run('wait', async () => { ran++; return 'ran'; }, { wait: 'background' });
    await settle(LOCK_WAIT_MS + 1);
    assert.ok(noticeIds(a.store.state()).includes('lock-wait'), 'the notice shows after 20 s');
    await finish(a.store.close(), 400);
    assert.equal(noticeIds(a.store.state()).includes('lock-wait'), false, 'the ended wait took its notice down');
    release();
    await finish(held);
    await finish(p);
    assert.equal(ran, 0, 'fn never ran');
  });

  /** A store over an unreadable list (so the hooks are still pending) whose `hw.schema` read throws once `armed.on` is set. */
  async function unreadableWithBrokenSchema(initial) {
    const armed = { on: false };
    const w = storeWorld({ initial });
    const calls = [];
    const wrap = (st) => ({
      get length() { return st.length; },
      key: (i) => st.key(i),
      getItem: (k) => {
        if (armed.on && k === 'hw.schema') throw new Error('storage unavailable');
        return st.getItem(k);
      },
      setItem: (k, v) => st.setItem(k, v),
      removeItem: (k) => st.removeItem(k),
    });
    const a = await openTab(w, 'A', { wrap }, { backups: async () => { calls.push('backups'); return { ok: true, failures: [] }; }, migrate: async () => { calls.push('migrate'); return { ok: true }; } });
    assert.deepEqual(calls, [], 'the unreadable load has not run the hooks');
    armed.on = true;
    return { w, a, calls };
  }

  test('run(allowUnreadable) on an unreadable store whose hw.schema read throws: failed unavailable, no hook, fn never runs, nothing written', async () => {
    const { w, a, calls } = await unreadableWithBrokenSchema({ 'hw.tasks': '{not json' });
    const before = storeWrites(w).length;
    let ran = false;
    const r = await finish(a.store.run('fix', async () => { ran = true; }, { allowUnreadable: true }));
    assert.deepEqual([r.status, r.cause], ['failed', 'unavailable']);
    assert.equal(ran, false);
    assert.deepEqual(calls, []);
    assert.equal(storeWrites(w).length, before);
    assert.deepEqual(nonShadow(w), []);
  });

  test('resetGroup on an unreadable store whose hw.schema read throws: failed unavailable, no hook, no prerestore backup, the key unchanged', async () => {
    const { w, a, calls } = await unreadableWithBrokenSchema({ 'hw.tasks': '{not json', 'mp.settings': '{bad' });
    const before = storeWrites(w).length;
    const r = await finish(a.store.resetGroup('mp.settings'));
    assert.deepEqual([r.status, r.cause], ['failed', 'unavailable']);
    assert.deepEqual(calls, []);
    assert.equal(w.read('mp.settings'), '{bad');
    assert.deepEqual(nonShadow(w), []);
    assert.equal(storeWrites(w).length, before);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('rescheduleItem: one item, one field (v1.5.2, item 1)', () => {
  const TASK = item('t_task', { title: 'task', due: '2026-12-23', dueTime: '09:30', reminders: [10, 1440], x_future: { a: [1, null] } });
  const EVENT = item('t_event', {
    title: 'overnight', kind: 'event', due: '2026-12-24', dueTime: '22:00', endTime: '02:00', location: 'Room 4', reminders: [60], x_future: 'kept', description: '**d**',
  });
  const STALE = item('t_stale', { title: 'undated', due: '', dueTime: '14:00', reminders: [30], x_unknown: 1 });
  const BARE = (({ due, completedAt, color, ...rest }) => rest)(item('t_bare', { title: 'bare' }));
  const BAD = item('t_bad', { title: 'bad date', due: '2026-02-30' });
  const DONE = item('t_done', { title: 'done', due: '2026-12-22', completed: true, completedAt: 5 });
  const LIST = listOf(TASK, EVENT, STALE, BARE, BAD, DONE);

  /** The stored list is `before` with `due` and `updatedAt` of the item `id` changed, byte for byte, and its seal matches. */
  function onlyMoved(w, before, id, to) {
    const stored = w.read('hw.tasks');
    const want = JSON.parse(before).map((t) => (t.id === id ? { ...t, due: to, updatedAt: NOW } : t));
    // the key order is the stored one (a field the item lacked is added at the end), so every other byte is as it was
    assert.equal(stored, JSON.stringify(want));
    assert.equal(w.read('hw.tasksSeal'), sealOf(stored));
  }

  for (const [label, id, from] of [
    ['a task with a time and reminders', 't_task', '2026-12-23'],
    ['an overnight event with a location, reminders and unknown fields', 't_event', '2026-12-24'],
    ['an undated item with a left-over time and reminders', 't_stale', ''],
    ['an item with no due, completedAt or color', 't_bare', ''],
    ['a stored date that is not one, which counts as none', 't_bad', ''],
    ['a completed task, which stays completed', 't_done', '2026-12-22'],
  ]) {
    test(`${label}: only due and updatedAt differ, the other items are byte for byte, the seal matches`, async () => {
      const w = storeWorld({ initial: sealedLocal(LIST) });
      const a = await openTab(w);
      const r = await finish(a.store.rescheduleItem(id, { from, to: '2027-01-05' }));
      assert.equal(r.status, 'written');
      assert.equal(r.id, id);
      onlyMoved(w, LIST, id, '2027-01-05');
      assert.deepEqual(r.after, { values: { due: '2027-01-05', updatedAt: NOW }, absent: [] });
      const was = JSON.parse(LIST).find((t) => t.id === id);
      assert.deepEqual(r.before, Object.hasOwn(was, 'due')
        ? { values: { due: was.due, updatedAt: was.updatedAt }, absent: [] }
        : { values: { updatedAt: was.updatedAt }, absent: ['due'] });
    });
  }

  const refusals = (list) => async (id, move) => {
    const w = storeWorld({ initial: sealedLocal(list) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    const writes = storeWrites(w).length;
    const r = await finish(a.store.rescheduleItem(id, move));
    assert.equal(storeWrites(w).length, writes, 'nothing was written');
    assert.equal(w.read('hw.tasks'), before);
    return r;
  };
  const MOVE = { from: '2026-12-23', to: '2026-12-25' };

  test('gone is missing', async () => {
    const r = await refusals(LIST)('t_zz', MOVE);
    assert.equal(r.status, 'missing');
  });

  test('inline data is refused inline, before the repeated, the date and the noop checks', async () => {
    const inline = (extra) => ({ ...INL[0], id: 't_inl', ...extra });
    for (const list of [listOf(inline({ due: '2026-12-23' })), listOf(inline({ due: '2026-12-25' })), listOf(inline({ due: '2026-12-01' })), listOf(inline({ due: '2026-12-23' }), item('t_inl'))]) {
      const r = await refusals(list)('t_inl', MOVE);
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'inline', ['t_inl']]);
    }
  });

  test('an id two entries hold is refused repeated for either twin, before the noop and the date checks', async () => {
    const twin = (due) => item('t_twin', { title: due, due });
    for (const [first, second] of [['2026-12-23', '2026-12-01'], ['2026-12-01', '2026-12-23'], ['2026-12-25', '2026-12-25']]) {
      const r = await refusals(listOf(twin(first), item('t_x'), twin(second)))('t_twin', MOVE);
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'repeated', ['t_twin']]);
    }
  });

  test('already on the day is a noop with no stamp, also when from is not the date it had', async () => {
    const r = await refusals(listOf(item('t_a', { due: '2026-12-25' })))('t_a', MOVE);
    assert.equal(r.status, 'noop');
  });

  test('a date that is not from is refused date-changed', async () => {
    for (const due of ['2026-12-24', '']) {
      const r = await refusals(listOf(item('t_a', { due })))('t_a', MOVE);
      assert.deepEqual([r.status, r.reason, r.ids], ['refused', 'date-changed', ['t_a']]);
    }
  });

  test('another tab dates the item after the load, and it is refused on the fresh list, not the memory\'s', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(TASK)), delivery: 'hold' });
    const a = await openTab(w);
    const next = listOf({ ...TASK, due: '2026-12-29' });
    sealedWrite(w, next);
    const r = await finish(a.store.rescheduleItem('t_task', MOVE));
    assert.deepEqual([r.status, r.reason], ['refused', 'date-changed']);
    assert.equal(w.read('hw.tasks'), next);
  });

  test('the store\'s gates: an unreadable list, and a closed store', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '{', 'hw.tasksSeal': '1:00000000' } });
    const a = await openTab(w);
    const r = await finish(a.store.rescheduleItem('t_a', MOVE));
    assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'unreadable']);
    const c = await openTab(storeWorld({ initial: sealedLocal(L0) }));
    await finish(c.store.close(), 400);
    const r2 = await finish(c.store.rescheduleItem('t_a', MOVE));
    assert.deepEqual([r2.status, r2.reason], ['refused', 'closed']);
  });

  test('a list too deep to print is failed stringify, and nothing is written', async () => {
    const deep = '['.repeat(100_000) + ']'.repeat(100_000);
    const w = storeWorld({ initial: sealedLocal(`[{"id":"t_deep","due":"2026-12-23","deep":${deep}}]`) });
    const a = await openTab(w);
    const before = storeWrites(w).length;
    const r = await finish(a.store.rescheduleItem('t_deep', MOVE));
    assert.deepEqual([r.status, r.cause], ['failed', 'stringify']);
    assert.equal(storeWrites(w).length, before);
  });

  test('a caller\'s mistake is a TypeError naming rescheduleItem and the field, never the value', async () => {
    const w = storeWorld({ initial: sealedLocal(L0) });
    const a = await openTab(w);
    const bad = [
      [['', MOVE], 'id'], [[5, MOVE], 'id'], [[{ index: 0 }, MOVE], 'id'], [[undefined, MOVE], 'id'],
      [['t_a'], 'move'], [['t_a', 'secretvalue'], 'move'],
      [['t_a', { to: '2026-12-25' }], 'from'], [['t_a', { from: null, to: '2026-12-25' }], 'from'], [['t_a', { from: 'secretvalue', to: '2026-12-25' }], 'from'],
      [['t_a', { from: '' }], 'to'], [['t_a', { from: '', to: '' }], 'to'], [['t_a', { from: '', to: '2026-02-30' }], 'to'], [['t_a', { from: '', to: '102026-12-25' }], 'to'],
    ];
    for (const [args, field] of bad) {
      await assert.rejects(a.store.rescheduleItem(...args), (e) => e instanceof TypeError && e.message.startsWith('rescheduleItem: ') && e.message.includes(field) && !e.message.includes('secretvalue'), JSON.stringify(args));
    }
    assert.equal(storeWrites(w).length, 0);
  });
});
