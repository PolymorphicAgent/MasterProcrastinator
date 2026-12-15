// Stale reads inside the lock (v1.2.3, brief item 22; roadmap §7). Does a page that has just been granted the `mp.tasks` Web Lock
// read what the previous holder (in another page) wrote? The store relies on it: it reads `hw.tasks` as the first statement of its
// in-lock callback, and a stale read would make a write lose another page's update.
//
// Two pages of one context ping-pong the real lock through `withTasksLock` of src/core/adapters.js on the harness page
// /tests/harness/core.html. Each round is `withTasksLock(async () => { read; write })`: the read is the callback's first synchronous
// statement (`local.get('mp.probe.stale')`), the write is the counter plus one, and the page requests the lock again at once.
// A third page holds the lock while both loops queue their first request and releases it only when `navigator.locks.query()` shows
// both queued, so the other page's request is always already queued while the holder writes, from the first round (the lock manager
// grants requests of one name in order: the writers must alternate A, B, A, B, ..., which the test also checks).
//
// The check, per round and over all rounds: every read equals, character for character, the value the previous holder wrote
// (`{ read, wrote }` is recorded per round), the counters read are 0, 1, 2, ... with none twice, and the final counter equals the
// total number of rounds of both pages (a stale read shows as a duplicate counter and a lost update). Rounds: 300 per page with a
// short value, 50 per page with a value padded to 1 MiB (512 Ki UTF-16 units) beside the counter. The probe key is removed at the end.
//
// What a pass shows: no stale read in these rounds, not that none can happen (in Chromium two pages of one context may share a
// renderer process, where a read is never stale). The test times nothing: every wait hangs on an event (the queue length, a settled
// promise), never on a delay.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';

guard();

const KEY = 'mp.probe.stale';
const SHORT_ROUNDS = 300;
const PADDED_ROUNDS = 50;
const PAD_UNITS = 512 * 1024; // 1 MiB of UTF-16 code units

async function openHarness(page) {
  await page.goto('/tests/harness/core.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__core?.ready === true);
}

// Runs in a page: starts the loop (returns at once) and keeps its promise in window.__probe.done. `tag` names the page.
function startLoop({ tag, rounds, padUnits, key }) {
  const { withTasksLock, createLocalAdapter } = window.__core.adapters;
  const local = createLocalAdapter();
  const pad = padUnits > 0 ? 'x'.repeat(padUnits) : '';
  const valueOf = (n) => (padUnits > 0 ? `${n}:${pad}` : String(n));
  const counterOf = (text) => {
    const i = text.indexOf(':');
    return Number(i === -1 ? text : text.slice(0, i));
  };
  const records = [];
  window.__probe = { records, tag, done: null };
  window.__probe.done = (async () => {
    for (let round = 0; round < rounds; round++) {
      await withTasksLock(async () => {
        const read = local.get(key); // the first synchronous statement of the callback
        const n = counterOf(read);
        const wrote = valueOf(n + 1);
        local.set(key, wrote);
        // Kept small: the counters, whether the whole read equals the value of its counter (the padding included), and the length.
        records.push({ page: tag, read: n, wrote: n + 1, exact: read === valueOf(n), length: read.length });
      });
    }
    return records;
  })();
}

async function probe(context, { rounds, padUnits }) {
  const holder = await context.newPage();
  const a = await context.newPage();
  const b = await context.newPage();
  for (const p of [holder, a, b]) await openHarness(p);
  try {
    // Seed the counter and hold the lock until both loops have queued.
    await holder.evaluate(async ([key, padUnits]) => {
      const { withTasksLock, createLocalAdapter, LOCK_TASKS } = window.__core.adapters;
      createLocalAdapter().set(key, padUnits > 0 ? `0:${'x'.repeat(padUnits)}` : '0');
      window.__holder = { release: null, started: false };
      window.__holder.done = withTasksLock(() => new Promise((resolve) => {
        window.__holder.started = true;
        window.__holder.release = resolve;
      }));
      window.__holder.name = LOCK_TASKS;
    }, [KEY, padUnits]);
    await holder.waitForFunction(() => window.__holder.started === true);
    await a.evaluate(startLoop, { tag: 'A', rounds, padUnits, key: KEY });
    await b.evaluate(startLoop, { tag: 'B', rounds, padUnits, key: KEY });
    // Both first requests are queued behind the holder when the lock manager lists two pending requests for the name.
    await holder.waitForFunction(async () => (await navigator.locks.query()).pending.filter((l) => l.name === window.__holder.name).length === 2);
    await holder.evaluate(async () => {
      window.__holder.release();
      await window.__holder.done;
    });
    const recordsA = await a.evaluate(() => window.__probe.done);
    const recordsB = await b.evaluate(() => window.__probe.done);
    const finalValue = await holder.evaluate(([key]) => {
      const local = window.__core.adapters.createLocalAdapter();
      const v = local.get(key);
      local.remove(key);
      return { counter: Number(v.slice(0, v.indexOf(':') === -1 ? v.length : v.indexOf(':'))), length: v.length, left: local.get(key) };
    }, [KEY]);
    return { recordsA, recordsB, finalValue };
  } finally {
    // The probe key never outlives the test (each test has its own context: this is for a failure halfway).
    await holder.evaluate((key) => window.__core.adapters.createLocalAdapter().remove(key), KEY).catch(() => {});
  }
}

function check({ recordsA, recordsB, finalValue }, { rounds, padUnits }, testInfo, kind) {
  const all = [...recordsA, ...recordsB].sort((x, y) => x.read - y.read);
  const total = 2 * rounds;
  const stale = [];
  const inexact = all.filter((r) => !r.exact);
  for (let i = 0; i < all.length; i++) {
    // The round with counter i must read exactly i (the previous holder's write), and write i + 1.
    if (all[i].read !== i || all[i].wrote !== i + 1) stale.push({ index: i, read: all[i].read, wrote: all[i].wrote, page: all[i].page });
  }
  const writers = all.map((r) => r.page).join('');
  const alternating = writers === 'AB'.repeat(rounds) || writers === 'BA'.repeat(rounds);
  testInfo.annotations.push({
    type: 'stale-read-probe',
    description: `${kind}: rounds ${recordsA.length} + ${recordsB.length} = ${all.length}, stale reads ${stale.length}, inexact reads ${inexact.length}, final counter ${finalValue.counter}, alternating ${alternating}`,
  });
  expect(recordsA).toHaveLength(rounds);
  expect(recordsB).toHaveLength(rounds);
  expect(stale, 'a round read a value other than the one the previous holder wrote').toEqual([]);
  expect(inexact, 'a read was not, character for character, the value of its counter').toEqual([]);
  expect(finalValue.counter, 'the final counter equals the total number of rounds: no lost update').toBe(total);
  if (padUnits > 0) expect(finalValue.length).toBe(String(total).length + 1 + padUnits);
  expect(finalValue.left, 'the probe key is removed at the end').toBeNull();
  // The lock manager grants the page that queued first: the pages alternate from the first round on (this is what makes the
  // other page's request always queued while the holder writes, so a stale read has every chance).
  expect(alternating, 'the two pages alternate: the other request was queued during every round').toBe(true);
}

test(`two pages ping-pong the mp.tasks lock, ${SHORT_ROUNDS} rounds each with a short value: every read is the previous holder's write`, { tag: '@smoke' }, async ({ context }, testInfo) => {
  const result = await probe(context, { rounds: SHORT_ROUNDS, padUnits: 0 });
  check(result, { rounds: SHORT_ROUNDS, padUnits: 0 }, testInfo, 'short');
});

test(`two pages ping-pong the mp.tasks lock, ${PADDED_ROUNDS} rounds each with a value padded to 1 MiB: every read is the previous holder's write`, { tag: '@smoke' }, async ({ context }, testInfo) => {
  test.setTimeout(120_000);
  const result = await probe(context, { rounds: PADDED_ROUNDS, padUnits: PAD_UNITS });
  check(result, { rounds: PADDED_ROUNDS, padUnits: PAD_UNITS }, testInfo, 'padded');
});
