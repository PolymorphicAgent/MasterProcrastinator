// tests/unit/core-contract.test.js (v1.2.1, brief item 16): every case of tests/harness/adapter-contract.js whose `envs` holds 'node',
// run over the fakes of the browser API (tests/helpers/fake-storage.js, fake-indexeddb.js) with the real adapter code. The same cases run
// on the real adapters in three engines in tests/e2e/core/core-contract.spec.js. The locks cases run for createLocks(navigator.locks)
// (Node 24's own Web Locks) and for createLocks(null) (the fallback). Cases use real timers (300 ms deadlines): no mock.timers here.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CASES } from '../harness/adapter-contract.js';
import { createFakeOrigin } from '../helpers/fake-storage.js';
import { createFakeIndexedDB } from '../helpers/fake-indexeddb.js';
import { PREVIEW_DB, createIdbAdapter, createLocalAdapter, createLocks } from '../../src/core/adapters.js';

const HOLD_KEY = '__hold__';
const NODE_QUOTA_CHARS = 400000; // L2's 100 KB fits, the probe below does not
const NODE_PROBE_CHARS = 450000;

function makeNodeEnv(locksKind) {
  const origin = createFakeOrigin({ quotaChars: NODE_QUOTA_CHARS });
  const tabA = origin.tab('A');
  const tabB = origin.tab('B');
  const fake = createFakeIndexedDB();
  const factory = fake.factory();
  const locks = locksKind === 'web' ? createLocks(navigator.locks) : createLocks(null);
  assert.equal(locks.kind, locksKind === 'web' ? 'web' : 'local');
  return {
    kind: 'node',
    local: createLocalAdapter({ storage: tabA.storage, events: tabA.events }),
    localRO: createLocalAdapter({ storage: tabA.storage, events: tabA.events, readOnly: true }),
    localB: createLocalAdapter({ storage: tabB.storage, events: tabB.events }),
    idb: createIdbAdapter({ factory }),
    idbRO: createIdbAdapter({ factory, readOnly: true }),
    preview: createIdbAdapter({ factory, names: [PREVIEW_DB] }),
    locks,
    quotaProbeChars: NODE_PROBE_CHARS,
    rawGet: (key) => (origin.map.has(key) ? origin.map.get(key) : null),
    createDb: (name, version, stores) => fake.seed(name, version, stores, []),
    databaseNames: async () => fake.names(),
    inspectDb: async (name) => {
      // The fake opens only at a version >= 1 and refuses a lower one than the database has: try upward until it opens.
      let conn = null;
      for (let version = 1; conn === null; version++) {
        conn = await new Promise((resolve, reject) => {
          const request = factory.open(name, version);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => (request.error.name === 'VersionError' ? resolve(null) : reject(request.error));
        });
      }
      try {
        const names = Array.from(conn.objectStoreNames);
        const tx = names.length > 0 ? conn.transaction(names, 'readonly') : null;
        return { version: conn.version, stores: names.map((n) => ({ name: n, keyPath: tx.objectStore(n).keyPath })) };
      } finally {
        conn.close();
      }
    },
    // A readwrite transaction whose one get never completes, so nothing else on the store runs until release() aborts it.
    holdStore: async (dbName, store) => {
      const conn = await new Promise((resolve, reject) => {
        const request = factory.open(dbName, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const tx = conn.transaction(store, 'readwrite');
      const before = fake.onRequest;
      fake.onRequest = (info) => (info.key === HOLD_KEY ? { kind: 'never' } : undefined);
      try {
        tx.objectStore(store).get(HOLD_KEY);
      } finally {
        fake.onRequest = before;
      }
      return () => {
        try {
          tx.abort();
        } catch {
          // already finished
        }
        conn.close();
      };
    },
    transactionCount: () => fake.log.filter((e) => e.db !== undefined).length,
    body: (text) => ({ blob: new Blob([text], { type: 'text/plain' }) }),
    bodyText: async (record) => record.blob.text(),
  };
}

describe('the adapter contract over the fakes', () => {
  const nodeCases = CASES.filter((c) => c.envs.includes('node'));

  test('the contract lists every group, and the case names are unique', () => {
    assert.ok(nodeCases.length >= 20);
    assert.equal(new Set(CASES.map((c) => c.name)).size, CASES.length);
    for (const group of ['local', 'idb', 'locks']) assert.ok(CASES.some((c) => c.group === group), group);
    assert.deepEqual(CASES.filter((c) => c.name.startsWith('L7')).map((c) => [...c.envs]), [['node']], 'L7 is Node only');
    for (const c of CASES) assert.ok(c.envs.length >= 1 && typeof c.run === 'function', c.name);
  });

  for (const c of nodeCases) {
    if (c.group === 'locks') {
      for (const kind of ['web', 'local']) {
        test(`${c.name} [${kind}]`, async () => {
          await c.run(makeNodeEnv(kind));
        });
      }
    } else {
      test(c.name, async () => {
        await c.run(makeNodeEnv('local'));
      });
    }
  }
});
