// The adapter contract of src/core/adapters.js on the real storage of Chromium, Firefox and WebKit (v1.2.1, brief item 16).
//
// The page is a dev-only harness (tests/harness/core.html): it imports src/core/ and tests/harness/adapter-contract.js under classic's CSP
// and puts them on window.__core. This spec runs one contract case per test (the same cases that tests/unit/core-contract.test.js runs in
// Node over the fakes), the locks cases once per lock kind, and then three tests of its own: two pages and one lock, two pages and the
// real `storage` events, and the seal that classic accepts. Every test is tagged @smoke so firefox and webkit run it too.
//
// The cases I11 and I12 (v1.2.2) are the preview adapter's: `env.preview` is a writable adapter over `mpPreview`.
//
// A case that an engine cannot run for a reason outside our code is skipped there with its reason (none yet).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal } from '../../helpers/seed.js';
import { sealOf } from '../../helpers/seal.js';
import { classicVersion } from '../../helpers/classic-version.js';
import { CASES } from '../../harness/adapter-contract.js';
import { gotoClassic } from '../classic/ready.js';

guard();

async function openHarness(page) {
  await page.goto('/tests/harness/core.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
  await page.waitForFunction(() => window.__core?.ready === true);
}

test('the page loads every core module with no console error', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  const names = await page.evaluate(() => Object.keys(window.__core).sort());
  expect(names).toEqual(['adapters', 'bus', 'ids', 'ready', 'raw', 'runCase', 'schema', 'semver'].sort());
  const exported = await page.evaluate(() => Object.keys(window.__core.adapters).sort());
  // Changes on purpose in v1.2.2: PREVIEW_DB, KV_STORE, assertHeld, isHeld and withTasksLock join the v1.2.1 exports.
  // Changes on purpose in v1.2.3: FRESH_READ_MS, LOCK_GEN_KEY, LOCK_RECEIPT_PREFIX and StaleReadError (the fresh-read guard) join them.
  // Changes on purpose in v1.3.8: createPreviewCopyAdapter (the preview copy's lifecycle, item 1) joins them.
  expect(exported).toEqual([
    'DB_LAYOUTS', 'FILES_DB', 'FILES_STORE', 'FRESH_READ_MS', 'KV_STORE', 'LOCK_GEN_KEY', 'LOCK_PREVIEW', 'LOCK_RECEIPT_PREFIX', 'LOCK_TASKS',
    'OPEN_TIMEOUT_MS', 'OP_DEADLINE_MS', 'PREVIEW_DB', 'ReadOnlyError', 'StaleReadError', 'assertHeld', 'createAdapters', 'createIdbAdapter',
    'createLocalAdapter', 'createLocks', 'createPreviewCopyAdapter', 'fnv1a32', 'isHeld', 'locks', 'sealOf', 'withTasksLock',
  ]);
});

for (const c of CASES.filter((x) => x.envs.includes('browser'))) {
  const kinds = c.group === 'locks' ? ['web', 'local'] : [null];
  for (const kind of kinds) {
    test(`contract ${c.name}${kind ? ` [${kind}]` : ''}`, { tag: '@smoke' }, async ({ page }, testInfo) => {
      await openHarness(page);
      const result = await page.evaluate(([name, locksKind]) => window.__core.runCase(name, locksKind ?? 'web'), [c.name, kind]);
      if (result === 'ok-no-blob') {
        // Playwright's WebKit cannot store a Blob in IndexedDB (the same engine limit as tests/e2e/classic/smoke-engines.spec.js): the case ran
        // with a text field in the record in place of the Blob. Anywhere else this is a failure.
        expect(testInfo.project.name, 'only WebKit is known to be unable to store a Blob in IndexedDB').toBe('webkit');
        testInfo.annotations.push({ type: 'untestable', description: 'WebKit: IndexedDB cannot store a Blob here (engine); the case stored a text field instead' });
      } else {
        expect(result).toBe('ok');
      }
    });
  }
}

test('two pages, one lock: the second page\'s ifAvailable gets null and its waiting request runs only after the first releases (web kind)', { tag: '@smoke' }, async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await openHarness(a);
  await openHarness(b);
  await a.evaluate(() => {
    const { createLocks, LOCK_TASKS } = window.__core.adapters;
    const locks = createLocks(navigator.locks);
    window.__a = { release: null, started: false };
    window.__a.done = locks.request(LOCK_TASKS, () => new Promise((resolve) => {
      window.__a.started = true;
      window.__a.release = resolve;
    }));
  });
  await a.waitForFunction(() => window.__a.started === true);
  const got = await b.evaluate(async () => {
    const { createLocks, LOCK_TASKS } = window.__core.adapters;
    const locks = createLocks(navigator.locks);
    const whenAvailable = await locks.request(LOCK_TASKS, { ifAvailable: true }, (lock) => lock);
    window.__b = { ran: false };
    window.__b.done = locks.request(LOCK_TASKS, () => {
      window.__b.ran = true;
    });
    return whenAvailable;
  });
  expect(got).toBeNull();
  // Give the lock manager a chance to run B's waiter wrongly: a round trip through both pages.
  await a.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(await b.evaluate(() => window.__b.ran)).toBe(false);
  await a.evaluate(async () => {
    window.__a.release();
    await window.__a.done;
  });
  await b.waitForFunction(() => window.__b.ran === true);
  await b.evaluate(() => window.__b.done);
});

test('two pages, real storage events: the other page gets a set and a remove with old and new values, the writer gets nothing, unsubscribe stops it', { tag: '@smoke' }, async ({ context }, testInfo) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await openHarness(a);
  await openHarness(b);
  // Probe with a bare window listener first: Playwright's WebKit build here delivers no `storage` event to another page of the context at all
  // (the value does arrive). That is the engine, not the adapter; anywhere else a silent probe is a failure.
  await b.evaluate(() => {
    window.__probe = [];
    window.addEventListener('storage', (e) => window.__probe.push(e.key));
  });
  await a.evaluate(() => localStorage.setItem('mp.contract.probe', '1'));
  const probed = await expect.poll(() => b.evaluate(() => window.__probe.length), { timeout: 3000 }).toBe(1).then(() => true, () => false);
  if (!probed) {
    expect(testInfo.project.name, 'only WebKit is known to deliver no storage event between pages').toBe('webkit');
    testInfo.annotations.push({ type: 'untestable', description: "WebKit: no `storage` event reaches another page of the context (engine); the adapter's onChange is checked over the fake only" });
    return;
  }
  const subscribe = () => {
    window.__events = [];
    const local = window.__core.adapters.createLocalAdapter();
    window.__off = local.onChange((e) => window.__events.push(e));
  };
  await a.evaluate(subscribe);
  await b.evaluate(subscribe);
  await a.evaluate(() => {
    const local = window.__core.adapters.createLocalAdapter();
    local.set('mp.contract.k', 'one');
    local.set('mp.contract.k', 'two');
    local.remove('mp.contract.k');
  });
  await expect.poll(() => b.evaluate(() => window.__events.length)).toBe(3);
  expect(await b.evaluate(() => window.__events)).toEqual([
    { key: 'mp.contract.k', oldValue: null, newValue: 'one' },
    { key: 'mp.contract.k', oldValue: 'one', newValue: 'two' },
    { key: 'mp.contract.k', oldValue: 'two', newValue: null },
  ]);
  expect(await a.evaluate(() => window.__events)).toEqual([]);
  // After unsubscribing, B gets nothing: a sentinel subscription on B (never removed) has seen the write, so the unsubscribed listener has had its turn.
  await b.evaluate(() => {
    window.__sentinel = [];
    window.__core.adapters.createLocalAdapter().onChange((e) => window.__sentinel.push(e.newValue));
    window.__off();
  });
  await a.evaluate(() => window.__core.adapters.createLocalAdapter().set('mp.contract.k', 'three'));
  await expect.poll(() => b.evaluate(() => window.__sentinel)).toEqual(['three']);
  expect(await b.evaluate(() => window.__events.length)).toBe(3);
});

test('the seal classic accepts: the v2 local adapter writes the seal and then the list, and classic loads it with no notice and writes none of the three keys', { tag: '@smoke' }, async ({ page }) => {
  const list = [
    { id: 't_core_one', title: 'First task from v2', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1797152400000 },
    { id: 't_core_two', title: 'Second task from v2', due: '2026-12-20', description: 'x', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1797152400001 },
  ];
  await openHarness(page);
  await page.evaluate(([text, version]) => {
    const { createLocalAdapter, sealOf } = window.__core.adapters;
    const local = createLocalAdapter();
    local.set('noFirstVisit', 'true');
    local.set('lastLoadedVersion', JSON.stringify(version));
    local.set('hw.tasksSeal', sealOf(text)); // the seal first, then the list, as every writer does (roadmap section 4.1)
    local.set('hw.tasks', text);
  }, [JSON.stringify(list), classicVersion()]);
  const before = await readLocal(page, ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken']);
  expect(before['hw.tasksSeal']).toBe(sealOf(JSON.stringify(list)));
  await gotoClassic(page);
  await expect(page.locator('#todoList > li')).toHaveCount(2);
  await expect(page.locator('#notice')).toBeEmpty();
  expect(await readLocal(page, ['hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken'])).toEqual(before);
});
