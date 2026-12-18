// tests/unit/core-store-seen.test.js (v1.3.3, brief item 2): `tx.markSeen({ welcomed, version })`, the one write of `mp.welcomed` and
// `mp.lastSeenVersion`, over the fakes with the real adapters (tests/helpers/store-world.js), `mock.timers` driving every timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress file's Log names them): the version
// compare dropped (a lower version replaces a higher one); the write order swapped (`mp.lastSeenVersion` before `mp.welcomed`); an
// `emitChange` added after the write; a `scheduleShadow` added after the write; `welcomed` written even when the stored value is `'1'`;
// the `ReadOnlyError` turned into a failed result; the later key attempted after a failed first write.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { LOCK_GEN_KEY, ReadOnlyError } from '../../src/core/adapters.js';
import { SHADOW_DEBOUNCE_MS } from '../../src/core/store.js';

const NOW = 1_800_000_000_000;
const W = 'mp.welcomed';
const V = 'mp.lastSeenVersion';
const L0 = JSON.stringify([item('t_a', { title: 'a' })]);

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

async function openTab(w, label = 'A', opts) {
  const t = w.tab(label, opts);
  stores.push(t.store);
  await finish(t.store.load(), 400);
  await t.store.idle();
  return t;
}

const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const seenWrites = (w) => storeWrites(w).filter((e) => e.key === W || e.key === V);
const shadowKeys = (w) => w.backupKeys().filter((k) => k.startsWith('b_shadow_'));
const mark = (t, opts) => finish(t.store.run('seen', async (tx) => tx.markSeen(opts)));
const base = () => ({ ...sealedLocal(L0), 'hw.schema': '2', noFirstVisit: 'true' });

describe('tx.markSeen (v1.3.3, item 2): the writes', () => {
  test('both given on an empty profile: mp.welcomed "1" then mp.lastSeenVersion, written text byte for byte, one result', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    const n = seenWrites(w).length;
    const r = await mark(a, { welcomed: true, version: '1.3.3' });
    assert.deepEqual({ ...r }, { status: 'written', wrote: [W, V], ctx: {} });
    assert.equal(w.read(W), '1');
    assert.equal(w.read(V), '1.3.3');
    assert.deepEqual(seenWrites(w).slice(n).map((e) => [e.op, e.key, e.value]), [['set', W, '1'], ['set', V, '1.3.3']], 'welcomed first (mutation: order swapped)');
  });

  test('only a version: just mp.lastSeenVersion; only welcomed: just mp.welcomed', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    const r1 = await mark(a, { version: '1.3.0' });
    assert.deepEqual({ ...r1 }, { status: 'written', wrote: [V], ctx: {} });
    assert.equal(w.read(W), null);
    const r2 = await mark(a, { welcomed: true });
    assert.deepEqual({ ...r2 }, { status: 'written', wrote: [W], ctx: {} });
    assert.equal(w.read(V), '1.3.0');
    assert.equal(w.read(W), '1');
  });

  test('it only moves up: an equal or higher stored version is a noop and writes nothing (mutation: the compare dropped)', async () => {
    const w = storeWorld({ initial: { ...base(), [V]: '2.0.0', [W]: '1' } });
    const a = await openTab(w);
    const n = storeWrites(w).length;
    for (const version of ['1.3.3', '2.0.0']) {
      const r = await mark(a, { welcomed: true, version });
      assert.deepEqual({ ...r }, { status: 'noop', ctx: {} }, version);
    }
    assert.equal(w.read(V), '2.0.0');
    assert.equal(storeWrites(w).length, n);
    const up = await mark(a, { version: '2.0.1' });
    assert.equal(up.status, 'written');
    assert.equal(w.read(V), '2.0.1');
  });

  test('numbers compare as numbers: 1.9.0 stored, 1.10.0 given is written; 1.10.0 stored, 1.9.0 given is a noop', async () => {
    const w = storeWorld({ initial: { ...base(), [V]: '1.9.0' } });
    const a = await openTab(w);
    assert.equal((await mark(a, { version: '1.10.0' })).status, 'written');
    assert.equal(w.read(V), '1.10.0');
    assert.equal((await mark(a, { version: '1.9.0' })).status, 'noop');
    assert.equal(w.read(V), '1.10.0');
  });

  test('garbage, "" and a non-version stored value are replaced; mp.welcomed is written unless it is exactly "1"', async () => {
    for (const garbage of ['', 'garbage', 'v1.3.3', '1.3', '1.3.3 ', '01.3.3']) {
      const w = storeWorld({ initial: { ...base(), [V]: garbage, [W]: garbage } });
      const a = await openTab(w);
      const r = await mark(a, { welcomed: true, version: '1.3.3' });
      assert.deepEqual({ ...r }, { status: 'written', wrote: [W, V], ctx: {} }, JSON.stringify(garbage));
      assert.equal(w.read(V), '1.3.3');
      assert.equal(w.read(W), '1');
      await a.store.close();
    }
  });

  test('mp.welcomed already "1" is not written again (mutation: written regardless); a noop writes nothing', async () => {
    const w = storeWorld({ initial: { ...base(), [W]: '1' } });
    const a = await openTab(w);
    const r = await mark(a, { welcomed: true, version: '1.3.3' });
    assert.deepEqual({ ...r }, { status: 'written', wrote: [V], ctx: {} });
    assert.deepEqual(seenWrites(w).map((e) => e.key), [V]);
    const n = storeWrites(w).length;
    assert.equal((await mark(a, { welcomed: true, version: '1.3.3' })).status, 'noop');
    assert.equal(storeWrites(w).length, n);
  });

  test('no change event and no shadow: neither key is shown by the store nor restored from a backup (mutations: an emitChange, a scheduleShadow)', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    const events = [];
    a.store.on('change', (e) => events.push(e.what));
    await settle(SHADOW_DEBOUNCE_MS + 200);
    const before = shadowKeys(w);
    const r = await mark(a, { welcomed: true, version: '1.3.3' });
    assert.equal(r.status, 'written');
    await settle(SHADOW_DEBOUNCE_MS + 500);
    assert.deepEqual(events, []);
    assert.deepEqual(shadowKeys(w), before, 'no shadow taken after the write');
  });
});

describe('tx.markSeen: failures', () => {
  test('a failed first write: failed with the cause, nothing else written, the later key not attempted, the write-failed notice names the key', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === W);
    const r = await mark(a, { welcomed: true, version: '1.3.3' });
    assert.deepEqual([r.status, r.cause, r.error?.name, r.wrote], ['failed', 'full', 'QuotaExceededError', []]);
    assert.equal(w.read(W), null);
    assert.equal(w.read(V), null, 'the later key is not attempted (mutation: attempted)');
    assert.deepEqual({ ...a.store.state().notices.find((n) => n.id === 'write-failed') }, { id: 'write-failed', kind: 'write-failed', cause: 'full', key: W });
  });

  test('a failed second write names the key written before it', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    w.origin.failWrites(({ key }) => key === V);
    const r = await mark(a, { welcomed: true, version: '1.3.3' });
    assert.deepEqual([r.status, r.cause, r.wrote], ['failed', 'full', [W]]);
    assert.equal(w.read(W), '1');
    assert.equal(w.read(V), null);
    assert.equal(a.store.state().notices.find((n) => n.id === 'write-failed').key, V);
  });

  test('a throwing read is failed unavailable with nothing written', async () => {
    const w = storeWorld({ initial: base() });
    const t = w.tab('R', {
      wrap: (storage) => new Proxy(storage, {
        get(target, prop) {
          if (prop === 'getItem') return (k) => { if (k === V) throw new Error('boom'); return target.getItem(k); };
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    });
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await t.store.idle();
    const r = await mark(t, { welcomed: true, version: '1.3.3' });
    assert.deepEqual([r.status, r.cause, r.error?.message], ['failed', 'unavailable', 'boom']);
    assert.equal(seenWrites(w).length, 0);
  });

  test('a ReadOnlyError of the adapter passes through the run and shows no write-failed notice (mutation: turned into a failed result)', async () => {
    const w = storeWorld({ initial: base() });
    const t = w.tab('R', {
      wrap: (storage) => new Proxy(storage, {
        get(target, prop) {
          if (prop === 'setItem') return (k, v) => { if (k === W) throw new ReadOnlyError('set', k); return target.setItem(k, v); };
          const v = target[prop];
          return typeof v === 'function' ? v.bind(target) : v;
        },
      }),
    });
    stores.push(t.store);
    await finish(t.store.load(), 400);
    await t.store.idle();
    await assert.rejects(finish(t.store.run('seen', async (tx) => tx.markSeen({ welcomed: true, version: '1.3.3' }))), ReadOnlyError);
    assert.equal(w.read(V), null);
    assert.equal(t.store.state().notices.some((n) => n.kind === 'write-failed'), false);
  });

  test('a dead token is failed (lock) and nothing is written', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    let kept;
    await finish(a.store.run('seen', async (tx) => { kept = tx; return 1; }));
    const n = storeWrites(w).length;
    const d = kept.markSeen({ welcomed: true, version: '1.3.3' });
    assert.deepEqual([d.status, d.cause, d.ctx], ['failed', 'lock', {}]);
    assert.equal(storeWrites(w).length, n);
    assert.equal(w.read(V), null);
  });
});

describe('tx.markSeen: the arguments and the gate', () => {
  test('every bad argument is a TypeError naming markSeen and the field', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    await finish(a.store.run('seen', async (tx) => {
      const cases = [
        [undefined, /options/], [null, /options/], ['1.3.3', /options/], [[], /options/], [5, /options/],
        [{}, /welcomed or options\.version/], [{ welcomed: undefined }, /welcomed or options\.version/],
        [{ welcomed: false }, /welcomed/], [{ welcomed: 'yes' }, /welcomed/], [{ welcomed: 1 }, /welcomed/], [{ welcomed: null, version: '1.3.3' }, /welcomed/],
        [{ version: 'v1.3.3' }, /version/], [{ version: '1.3' }, /version/], [{ version: '' }, /version/], [{ version: 3 }, /version/], [{ version: null }, /version/],
        [{ welcomed: true, version: 'x' }, /version/],
      ];
      for (const [opts, field] of cases) {
        assert.throws(() => tx.markSeen(opts), (e) => e instanceof TypeError && /markSeen/.test(e.message) && field.test(e.message), JSON.stringify(opts));
      }
    }));
    assert.equal(seenWrites(w).length, 0, 'a refused call writes nothing');
  });

  test('a prerelease and a build-metadata version are versions: written as given', async () => {
    const w = storeWorld({ initial: base() });
    const a = await openTab(w);
    assert.equal((await mark(a, { version: '1.3.3-rc.1' })).status, 'written');
    assert.equal(w.read(V), '1.3.3-rc.1');
    assert.equal((await mark(a, { version: '1.3.3' })).status, 'written', 'the release is above its prerelease');
    assert.equal(w.read(V), '1.3.3');
  });

  test('refused like a tasks write in a read-only store: nothing is written and fn never runs', async () => {
    const w = storeWorld({ initial: { 'hw.tasks': '[{"id":', 'hw.tasksSeal': '3:00000000' } });
    const a = await openTab(w);
    assert.equal(a.store.state().readOnly, 'unreadable');
    let ran = false;
    const r = await finish(a.store.run('seen', async (tx) => { ran = true; return tx.markSeen({ welcomed: true, version: '1.3.3' }); }));
    assert.deepEqual([r.status, r.reason, r.why], ['refused', 'read-only', 'unreadable']);
    assert.equal(ran, false);
    assert.equal(w.read(V), null);
    assert.equal(w.read(W), null);
  });

  test('refused while a foreign decision is pending', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(L0), 'hw.schema': '2', noFirstVisit: 'true' }, files: ['f_old'] });
    const a = await openTab(w);
    w.fake.onRequest = ({ op }) => (op === 'put' ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
    w.origin.write('hw.tasks', JSON.stringify([item('t_a', { title: 'old' })]));
    await settle(400);
    assert.ok(a.store.state().pendingForeign !== null);
    let ran = false;
    const r = await finish(a.store.run('seen', async (tx) => { ran = true; return tx.markSeen({ version: '1.3.3' }); }));
    assert.deepEqual([r.status, r.reason], ['refused', 'foreign-pending']);
    assert.equal(ran, false);
    assert.equal(w.read(V), null);
  });
});
