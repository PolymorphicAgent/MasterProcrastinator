// Stale reads inside the lock (v1.2.3, brief item 22; roadmap §7, §4.4). Does a page that has just been granted the `mp.tasks` Web
// Lock read what the previous holder (in another page) wrote? Part 1 (37bf72a) found that it may not, in every engine: Firefox and
// WebKit showed stale reads in every run, Chromium once. So the lock helper proves its reads fresh (withTasksLock's `local` option,
// src/core/adapters.js): a hold that changed localStorage writes the counter `mp.lockGen` last and takes the receipt lock
// `mp.tasks.gen:<counter>` before it releases `mp.tasks`; the next holder reads `navigator.locks.query()` and reads again, in later
// tasks, until the stored counter has reached the newest receipt (or the receipt is its own), and fails at FRESH_READ_MS.
//
// Two pages of one context ping-pong the real lock through `withTasksLock` on the harness page /tests/harness/core.html. Each round
// reads two keys as the first synchronous statements of the callback, then writes both with the counter plus one: `mp.probe.stale.a`
// first (padded to 1 MiB in the padded kind), then `mp.probe.stale.b` (short), so a read that sees `b` but not `a` would show too.
// A third page holds the lock while both loops queue their first request and releases it only when `navigator.locks.query()` shows
// both queued. The lock manager grants requests of one name in order, so most rounds read the other page's write (a handover); the
// guarded test asserts at least one handover per two rounds (599 of 600 were seen), since a page may win twice in a row when the
// other page's next request comes late.
//
// Two variants of each round kind, in the same run:
//   - guarded: `withTasksLock(fn, { local })`. Every read must equal, character for character, what the previous holder wrote, and the
//     final counter must equal the total number of rounds (no lost update). This is the check the store relies on.
//   - raw: `withTasksLock(fn)` with no `local` (part 1's probe): its stale reads are counted and annotated, never a failure (they show
//     that the probe still has teeth in this engine; Chromium usually shows none). WebKit's raw reads often see `a` but not
//     yet `b` (a prefix, which the counter written last covers). The reverse is counted too but not asserted: stale holders overlap in
//     the raw rounds, so a reader can take one holder's `b` and another's `a` (seen about once in 600 rounds in WebKit). The premise the
//     check rests on, one holder's writes arriving in its order, is asserted by the guarded variant, where holders never overlap.
// The guarded variant also counts the reads of `mp.lockGen` (a counting Storage over localStorage): every read past one per round is a
// re-read the check made because the counter hadn't arrived yet, i.e. a stale read it caught. Annotated, never asserted.
//
// What a pass shows: no stale read got past the check in these rounds, not that none can (in Chromium two pages of one context may
// share a renderer process). The test times nothing: every wait hangs on an event (the queue length, a settled promise).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';

guard();

const KEY_A = 'mp.probe.stale.a';
const KEY_B = 'mp.probe.stale.b';
const GEN_KEY = 'mp.lockGen';
const SHORT_ROUNDS = 300;
const PADDED_ROUNDS = 50;
const PAD_UNITS = 512 * 1024; // 1 MiB of UTF-16 code units

async function openHarness(page) {
  await page.goto('/tests/harness/core.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__core?.ready === true);
}

// Runs in a page: starts the loop (returns at once) and keeps its promise in window.__probe.done. `tag` names the page.
function startLoop({ tag, rounds, padUnits, keyA, keyB, genKey, guarded }) {
  const { withTasksLock, createLocalAdapter } = window.__core.adapters;
  let genReads = 0;
  // A Storage that counts the reads of the counter key, over the page's own localStorage.
  const counting = {
    getItem(k) {
      if (k === genKey) genReads++;
      return localStorage.getItem(k);
    },
    setItem: (k, v) => localStorage.setItem(k, v),
    removeItem: (k) => localStorage.removeItem(k),
    key: (i) => localStorage.key(i),
    get length() {
      return localStorage.length;
    },
  };
  const local = createLocalAdapter({ storage: counting });
  const pad = padUnits > 0 ? 'x'.repeat(padUnits) : '';
  const valueA = (n) => (padUnits > 0 ? `${n}:${pad}` : String(n));
  const counterOf = (text) => {
    if (typeof text !== 'string') return NaN;
    const i = text.indexOf(':');
    return Number(i === -1 ? text : text.slice(0, i));
  };
  const options = guarded ? { local } : {};
  const records = [];
  window.__probe = { records, tag, done: null, genReads: () => genReads };
  window.__probe.done = (async () => {
    for (let round = 0; round < rounds; round++) {
      await withTasksLock(async () => {
        const readA = local.get(keyA); // the first synchronous statements of the callback
        const readB = local.get(keyB);
        const n = counterOf(readB);
        local.set(keyA, valueA(n + 1));
        local.set(keyB, String(n + 1));
        // Kept small: the counters, and whether the whole of `a` equals the value of its counter (the padding included).
        records.push({ page: tag, a: counterOf(readA), b: n, exact: readA === valueA(counterOf(readA)) });
      }, options);
    }
    return { records, genReads };
  })();
}

async function probe(context, { rounds, padUnits, guarded }) {
  const holder = await context.newPage();
  const a = await context.newPage();
  const b = await context.newPage();
  for (const p of [holder, a, b]) await openHarness(p);
  try {
    // Seed both keys and hold the lock until both loops have queued.
    await holder.evaluate(async ([keyA, keyB, padUnits]) => {
      const { withTasksLock, createLocalAdapter, LOCK_TASKS } = window.__core.adapters;
      const local = createLocalAdapter();
      local.set(keyA, padUnits > 0 ? `0:${'x'.repeat(padUnits)}` : '0');
      local.set(keyB, '0');
      window.__holder = { release: null, started: false, name: LOCK_TASKS };
      window.__holder.done = withTasksLock(() => new Promise((resolve) => {
        window.__holder.started = true;
        window.__holder.release = resolve;
      }));
    }, [KEY_A, KEY_B, padUnits]);
    await holder.waitForFunction(() => window.__holder.started === true);
    const loop = { rounds, padUnits, keyA: KEY_A, keyB: KEY_B, genKey: GEN_KEY, guarded };
    await a.evaluate(startLoop, { ...loop, tag: 'A' });
    await b.evaluate(startLoop, { ...loop, tag: 'B' });
    // Both first requests are queued behind the holder when the lock manager lists two pending requests for the name.
    await holder.waitForFunction(async () => (await navigator.locks.query()).pending.filter((l) => l.name === window.__holder.name).length === 2);
    await holder.evaluate(async () => {
      window.__holder.release();
      await window.__holder.done;
    });
    const resultA = await a.evaluate(() => window.__probe.done);
    const resultB = await b.evaluate(() => window.__probe.done);
    const finalValue = await holder.evaluate(([keyA, keyB, genKey]) => {
      const local = window.__core.adapters.createLocalAdapter();
      const va = local.get(keyA);
      const vb = local.get(keyB);
      for (const k of [keyA, keyB, genKey]) local.remove(k);
      return { a: Number(va.slice(0, va.indexOf(':') === -1 ? va.length : va.indexOf(':'))), b: Number(vb), length: va.length, left: [keyA, keyB, genKey].map((k) => local.get(k)) };
    }, [KEY_A, KEY_B, GEN_KEY]);
    return { resultA, resultB, finalValue };
  } finally {
    // The probe keys never outlive the test (each test has its own context: this is for a failure halfway).
    await holder.evaluate((keys) => {
      const local = window.__core.adapters.createLocalAdapter();
      for (const k of keys) local.remove(k);
    }, [KEY_A, KEY_B, GEN_KEY]).catch(() => {});
  }
}

function tally({ resultA, resultB, finalValue }, { rounds }) {
  const all = [...resultA.records, ...resultB.records].sort((x, y) => x.b - y.b || x.a - y.a);
  const stale = [];
  for (let i = 0; i < all.length; i++) {
    // The round with counter i must read exactly i in both keys (the previous holder's writes).
    if (all[i].a !== i || all[i].b !== i) stale.push({ index: i, a: all[i].a, b: all[i].b, page: all[i].page });
  }
  const inexact = all.filter((r) => !r.exact);
  let handovers = 0;
  for (let i = 1; i < all.length; i++) if (all[i].page !== all[i - 1].page) handovers++;
  const rereads = resultA.genReads + resultB.genReads - all.length;
  // For the raw variant, where one stale read shifts every later counter: the counters read by more than one round (each is a read
  // that missed the previous holder's write) and the rounds whose two keys disagreed.
  const twice = all.length - new Set(all.map((r) => r.b)).size;
  const torn = all.filter((r) => r.a !== r.b).length;
  const aBehind = all.filter((r) => r.a < r.b).length;
  return { all, stale, inexact, handovers, rereads, twice, torn, aBehind, lost: 2 * rounds - finalValue.b };
}

// Every round costs the lock grant, the check's query, a receipt lock and the counter write, and the check's pause() timers wait for
// the clock tick: on Windows (about 15 ms granularity) a guarded round took about 130 ms in WebKit (600 rounds in 79 s, a steady climb of
// about 3.3 rounds per 100 ms, measured with a progress print; not a stall), against about 9 ms on Linux (5 s). Only the deadline is
// sized for the platform; the rounds and every assertion are the same.
const SLOW = process.platform === 'win32' ? 3 : 1;

const KINDS = [
  { kind: 'short', rounds: SHORT_ROUNDS, padUnits: 0, timeout: 60_000 * SLOW },
  { kind: 'padded', rounds: PADDED_ROUNDS, padUnits: PAD_UNITS, timeout: 120_000 * SLOW },
];

for (const { kind, rounds, padUnits, timeout } of KINDS) {
  const what = padUnits > 0 ? `${rounds} rounds each with a value padded to 1 MiB` : `${rounds} rounds each with a short value`;

  test(`guarded: two pages ping-pong the mp.tasks lock with withTasksLock's fresh-read check, ${what}: every read is the previous holder's write`, { tag: '@smoke' }, async ({ context }, testInfo) => {
    test.setTimeout(timeout);
    const result = await probe(context, { rounds, padUnits, guarded: true });
    const t = tally(result, { rounds });
    testInfo.annotations.push({
      type: 'stale-read-probe',
      description: `guarded ${kind}: rounds ${t.all.length}, stale reads ${t.stale.length} (counters read twice ${t.twice}, keys disagreeing ${t.torn}), lost updates ${t.lost}, re-reads by the check ${t.rereads}, handovers ${t.handovers}`,
    });
    expect(result.resultA.records).toHaveLength(rounds);
    expect(result.resultB.records).toHaveLength(rounds);
    expect(t.stale, 'a guarded round read a value other than the one the previous holder wrote').toEqual([]);
    expect(t.inexact, 'a read was not, character for character, the value of its counter').toEqual([]);
    expect(result.finalValue.a, 'the final counter of the first key equals the total number of rounds: no lost update').toBe(2 * rounds);
    expect(result.finalValue.b, 'the final counter of the second key equals the total number of rounds: no lost update').toBe(2 * rounds);
    if (padUnits > 0) expect(result.finalValue.length).toBe(String(2 * rounds).length + 1 + padUnits);
    expect(result.finalValue.left, 'the probe keys and the counter are removed at the end').toEqual([null, null, null]);
    // Most rounds read the other page's write (the lock manager serves the queued request first): the check had work in every round.
    expect(t.handovers, 'at least half of the rounds read the other page\'s write').toBeGreaterThanOrEqual(rounds);
  });

  test(`raw: two pages ping-pong the mp.tasks lock without the check, ${what}: stale reads are counted, never a failure`, { tag: '@smoke' }, async ({ context }, testInfo) => {
    test.setTimeout(timeout);
    const result = await probe(context, { rounds, padUnits, guarded: false });
    const t = tally(result, { rounds });
    testInfo.annotations.push({
      type: 'stale-read-probe',
      description: `raw ${kind}: rounds ${t.all.length}, counters read twice ${t.twice}, keys disagreeing ${t.torn} (first key behind ${t.aBehind}), lost updates ${t.lost}, handovers ${t.handovers}`,
    });
    // The stale count is this engine's evidence, not a pass or fail (the guarded test is the check).
    expect(result.resultA.records).toHaveLength(rounds);
    expect(result.resultB.records).toHaveLength(rounds);
    // Not asserted here: whether a read can see the second key's new value with the first key's old one. In the raw rounds stale
    // holders overlap (page Y writes a=7, b=7, then page X, from a stale read, writes a=5, b=5), so a reader can take Y's b and then X's
    // a, which arrived between its two reads, with every writer's own order kept; it showed in WebKit about once in 600 rounds. The
    // premise the check rests on (one holder's writes arrive in its order, the counter last) is what the guarded test asserts: there the
    // holders never overlap and every round must read exactly the previous holder's value in both keys. The count is annotated above.
    expect(result.finalValue.left, 'the probe keys are removed at the end').toEqual([null, null, null]);
  });
}
