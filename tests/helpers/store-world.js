// tests/helpers/store-world.js (v1.2.3, part 3a): one fake origin and one fake IndexedDB shared by every "tab" of a unit test of
// src/core/store.js, with the real adapters over the fakes (tests/helpers/fake-storage.js, fake-indexeddb.js), and classic 1.1's own load
// acting on that shared storage (`classicLoad`).
//
//   const w = storeWorld({ initial: sealedLocal(list), backups: [record] });
//   const a = w.tab('A');                       // { store, local, storage }: a real-mode store over the shared fakes
//   await w.finish(a.store.load());             // drive a promise to its end under mock.timers
//   w.origin.write('hw.tasks', '[]');           // an old tab's write (no seal): events go to every tab
//   await w.settle(250);                        // advance the mocked clock by 250 ms, letting promises and native lock grants run
//
// It models the browser, not the store: a test enables `mock.timers` (`apis: ['setTimeout', 'Date']`) before it calls anything here and
// resets them afterwards, so the store's timers, the fakes' delays and the lock guard's pauses all run on one mocked clock. The lock is
// Node's own `navigator.locks`, shared by every tab of the process, so two stores of one world exclude each other.

import { mock } from 'node:test';
import { createFakeIndexedDB } from './fake-indexeddb.js';
import { createFakeOrigin } from './fake-storage.js';
import { loadStore } from './store-vm.js';
import { FILES_DB, PREVIEW_DB, createIdbAdapter, createLocalAdapter } from '../../src/core/adapters.js';
import { createStore } from '../../src/core/store.js';

const LAYOUT = [{ name: 'files', keyPath: 'id' }];

const flush = () => new Promise((r) => setImmediate(r));

/** Let promises and native lock grants run, with the clock where it is (timers due at the current time fire). */
async function rounds(n = 3) {
  for (let i = 0; i < n; i++) {
    await flush();
    mock.timers.tick(0);
  }
  await flush();
}

/**
 * Advance the mocked clock by `ms` in steps of at most 25 ms, letting promises run between steps (a timer's continuation sets the next
 * timer, so a single big tick would skip them). Exact: the clock moves by `ms`.
 */
export async function settle(ms = 0, stepMs = 25) {
  await rounds();
  let left = ms;
  while (left > 0) {
    const step = Math.min(left, stepMs);
    left -= step;
    mock.timers.tick(step);
    await rounds(2);
  }
  await rounds();
}

function track(promise) {
  const t = { state: 'pending', value: undefined, error: undefined };
  promise.then(
    (v) => {
      t.state = 'resolved';
      t.value = v;
    },
    (e) => {
      t.state = 'rejected';
      t.error = e;
    },
  );
  return t;
}

/**
 * Settle until the promise ends; while it is still pending after a few rounds, advance the mocked clock by `advanceMs` (once, in steps).
 * Resolves its value or throws its error; a promise that is still pending fails the test.
 */
export async function finish(promise, advanceMs = 0) {
  const t = track(promise);
  let advanced = false;
  for (let i = 0; i < 400 && t.state === 'pending'; i++) {
    await settle(0);
    if (i === 10 && advanceMs > 0 && t.state === 'pending' && !advanced) {
      advanced = true;
      await settle(advanceMs);
    }
  }
  if (t.state === 'pending') throw new Error('the call is still pending');
  if (t.state === 'rejected') throw t.error;
  return t.value;
}

/** A task as classic stores it (every field of the brief's examples); `extra` overrides. */
export const item = (id, extra = {}) => ({
  id, title: id, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1_799_000_000_000,
  updatedAt: 1_799_000_000_000, completedAt: null, ...extra,
});

/** A raw backup record (the shape `putBackup` stores) whose blob holds `keys` (raw strings), for a test that seeds one straight into the fake. */
export function rawBackup(kind, createdAt, { keys = {}, fileIds = [], app = '1.3.0', build = 'test-build' } = {}) {
  const text = JSON.stringify({ format: 'mp-backup', version: 1, kind, createdAt, app, build, keys });
  return {
    id: `b_${kind}_${createdAt}`, blob: new Blob([text], { type: 'application/json' }), name: `todo-backup-${kind}.json`, type: 'application/json',
    kind, createdAt, app, build, size: text.length, fileIds: [...fileIds].sort(), addedAt: createdAt,
  };
}

const fileRecord = (id) => ({ id, blob: new Blob([id]), name: id, type: 'text/plain' });

/**
 * `initial`: localStorage keys; `files`: file ids to seed as records; `backups`: raw `b_` records; `quotaChars`, `delivery` as the fake
 * origin takes them. `tab(label, { mode, wrap, app, build, openTimeoutMs, locks, local, options })` makes a store over the tab's storage
 * (`wrap(storage)` replaces the Storage the adapter reads and writes, for a lagging view or a recording one) and one factory of the
 * shared fake IndexedDB; `options` adds or overrides `createStore` options.
 */
export function storeWorld({ initial = {}, files = [], backups = [], quotaChars = Infinity, delivery = 'task' } = {}) {
  const origin = createFakeOrigin({ initial, quotaChars, delivery });
  const fake = createFakeIndexedDB();
  fake.seed(FILES_DB, 1, LAYOUT, [...files.map((id) => ['files', fileRecord(id)]), ...backups.map((r) => ['files', r])]);
  const world = {
    origin,
    fake,
    tab(label = 'A', {
      mode = 'real', wrap = null, app = '1.3.0', build = 'test-build', openTimeoutMs, locks, local: given = null, factory = null, options = {},
    } = {}) {
      const t = origin.tab(label);
      const storage = wrap === null ? t.storage : wrap(t.storage);
      let events = t.events;
      if (wrap !== null) {
        // the adapter keeps the events whose storageArea is its own Storage, so the wrapper must be the area of the events it gets
        events = new EventTarget();
        t.events.addEventListener('storage', (e) => {
          const copy = new Event('storage');
          Object.defineProperties(copy, {
            key: { value: e.key }, oldValue: { value: e.oldValue }, newValue: { value: e.newValue }, storageArea: { value: storage },
          });
          events.dispatchEvent(copy);
        });
      }
      const local = given ?? createLocalAdapter({ storage, events });
      const f = factory ?? fake.factory();
      const adapters = mode === 'real'
        ? { mode: 'real', idb: createIdbAdapter({ factory: f }), preview: null, local }
        : { mode: 'preview', idb: createIdbAdapter({ factory: f, readOnly: true }), preview: createIdbAdapter({ factory: f, names: [PREVIEW_DB] }), local };
      const opts = { adapters, local, app, build, ...options };
      if (openTimeoutMs !== undefined) opts.openTimeoutMs = openTimeoutMs;
      if (locks !== undefined) opts.locks = locks;
      return { store: createStore(opts), local, storage, label: t.label };
    },
    read: (key) => origin.map.get(key) ?? null,
    set: (key, value) => origin.write(key, value),
    /** The successful sets of a key made by a tab's adapter (an outside writer's are not counted). */
    writesOf: (key) => origin.log.filter((e) => e.key === key && e.tab !== null && e.op === 'set'),
    /** The `b_` record ids in IndexedDB, sorted. */
    backupKeys: () => fake.records(FILES_DB, 'files').map(([k]) => k).filter((k) => k.startsWith('b_')).sort(),
    /** The `keys` of a backup record's blob (the raw strings it holds). */
    async blobKeys(id) {
      const rec = fake.records(FILES_DB, 'files').find(([k]) => k === id)?.[1];
      if (rec === undefined) throw new Error('no such record');
      return JSON.parse(await rec.blob.text()).keys;
    },
    records: () => fake.records(FILES_DB, 'files'),
    record: (id) => fake.records(FILES_DB, 'files').find(([k]) => k === id)?.[1],
    queue: () => JSON.parse(origin.map.get('mp.pendingDeletes') ?? '[]'),
    finish,
    settle,
  };
  return world;
}

/**
 * Classic 1.1's own load over the shared storage: `loadStore()` over a copy of the origin's keys (the test realm's `Date` passed through, so
 * classic's marker carries the mocked time), `storeLoadBegin()`, its clock advanced 250 ms, then every successful `set` and `remove` of its
 * log replayed into the origin with `origin.write` (an outside writer: every tab gets the events). The way a unit test lets classic's own
 * load act on shared storage. Returns the classic context `s` (its `log` holds what classic wrote).
 */
export async function classicLoad(world) {
  const s = loadStore({ local: Object.fromEntries(world.origin.map), state: { loaded: false }, globals: { Date } });
  s.run('storeLoadBegin()');
  s.advance(250);
  for (const e of s.log) {
    if (e.failed) continue;
    if (e.op === 'set') world.origin.write(e.key, e.value);
    else if (e.op === 'remove') world.origin.write(e.key, null);
  }
  await settle(0);
  return s;
}

/**
 * Classic 1.1's own edit over the shared storage (v1.2.4, item 22): `classicLoad(world)`, then classic's `state.loaded = true` in the vm, then
 * `tasksCommit({ name: 'test', apply: <applySource> })` (`applySource` is the source text of a function `(list) => list | null`, which may
 * call classic's `patchTaskItem`; it runs inside the vm, on the freshly read list), the vm clock advanced 250 ms, and every successful `set`
 * and `remove` of `s.log` that `classicLoad` had not replayed written into the origin with `origin.write` (an outside writer: every tab gets
 * the events). The way a unit test lets classic 1.1 edit shared storage, for the round trips. Returns the classic context `s`.
 */
export async function classicCommit(world, applySource) {
  if (typeof applySource !== 'string') throw new TypeError('classicCommit: applySource must be the source text of a function');
  const s = await classicLoad(world);
  const replayed = s.log.length; // classicLoad replayed everything it wrote
  s.run('state.loaded = true');
  s.run(`tasksCommit({ name: 'test', apply: ${applySource} })`);
  s.advance(250);
  for (const e of s.log.slice(replayed)) {
    if (e.failed) continue;
    if (e.op === 'set') world.origin.write(e.key, e.value);
    else if (e.op === 'remove') world.origin.write(e.key, null);
  }
  await settle(0);
  return s;
}
