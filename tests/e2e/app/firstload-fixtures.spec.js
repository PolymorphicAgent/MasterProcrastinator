// The first real load from every fixture (v1.3.9, Part 5, S9): the root is the new app in real mode, so the first visit of every kind of profile
// the project knows (tests/fixtures: every file with a top-level `local`, listed at run time, and every case of v1-classic-corrupt-tasks.json) goes
// through the first-load code of v1.2.4, v1.3.3 and v1.3.8. Each test seeds one profile, opens `REAL_URL` (booted `ready`, no console error: guard()) and
// compares the origin's storage before and after (`snapshot`, `isolationDiff`) with the TABLE below.
//
// The table is keyed by what the seed holds, never by what the app did: `hw.schema` (absent, '2', newer) and whether `hw.tasks` is readable (absent,
// '' and a JSON array are; any other present value is not), and, for an absent schema, whether the profile holds a key a backup holds
// (`isBackedUpKey`, outside `NOT_COUNTED_KEYS`: an empty profile takes no `pre2`). The classification is judged on its own (ROW_OF names every fixture
// and case, so a new fixture without a row fails the first test), and a few modifiers that follow from the seed alone (a list without a seal gets
// one, a list that names files gets `mp.protectedFiles`, inline data moves, a stored marker and a due queue are handled) widen what a row allows.
//
//   absent     readable list, a key a backup holds: the items show (the Active and Completed counts of the stored list's views); `hw.schema` '2', the build
//              keys this build's, exactly one `b_pre2` (it counts as this build's prerelease: no `b_prerelease`, no `b_daily`), the `shadow` copy
//   empty      nothing a backup holds (v1-classic-first-visit): `hw.schema` '2', the build keys, the `shadow` copy and no other `b_` record
//   schema2    `hw.schema` '2' already (v2-classic-edited, no build key): no `b_pre2`, exactly one `b_prerelease`, `hw.schema` unchanged
//   unreadable an unreadable list: the read-only notice with Export raw data, no `hw.schema`, no build key, no `b_` record, no lock generation, and
//              `hw.tasks` byte for byte as seeded (the store enters read-only before the first-load hooks)
//   newer      `hw.schema` '3' (v2-future): the read-only notice with Reload, nothing written
//
// `v1-classic-11-written.json` holds `mp.classic: '1'`, so it runs twice: as it is (the root lands on /v1/ and the visit writes nothing: S1's routed
// /v1/ and snapshot) and with the key left out of the seed (its `absent` row: a profile classic 1.1 wrote, with a stored seal marker and a due queue).
// A fixture with a top-level `t0` gets the clock at it before the seed.
//
// Mutation each must fail on (shown once in a scratch copy, never committed; the progress Log names it): the store running the first-load hooks on an
// unreadable list (the `unreadable` rows fail: a `b_pre2` and `hw.schema` appear).

import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { readLocal, seed } from '../../helpers/seed.js';
import { snapshot } from '../../helpers/snapshot.js';
import { isolationDiff } from '../../helpers/isolation-diff.js';
import { REPO_ROOT } from '../../helpers/paths.js';
import { REAL_URL, SEED_URL, V1_URL } from '../../helpers/urls.js';
import { isBackedUpKey } from '../../../src/core/backups.js';
import { NOT_COUNTED_KEYS } from '../../../src/core/migrate.js';
import { isPastEvent, listView } from '../../../src/core/schema.js';
import { countsOf } from '../../../src/ui/progress.js';
import { completedSummary, noWebGL, pastSummary, stampOf, storeIdle, waitBooted } from './support.js';

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

guard();

const FIXTURES_DIR = path.join(REPO_ROOT, 'tests', 'fixtures');
const CORRUPT = 'v1-classic-corrupt-tasks';
const KEY = 'mp.classic';

/** The table's row of every fixture and case, by name (a literal, so a classification that goes wrong, or a fixture added without a row, fails). */
const ROW_OF = Object.freeze({
  'v1-bug-b02-links': 'absent',
  'v1-bug-b03-long-url': 'absent',
  'v1-bug-b03-short': 'absent',
  'v1-bug-b04-no-version': 'absent',
  'v1-bug-b06-html': 'absent',
  'v1-bug-b08-orphans': 'absent',
  'v1-bug-b09-attachment': 'absent',
  'v1-bug-b10': 'absent',
  'v1-bug-b11': 'absent',
  'v1-classic-11-written': 'absent',
  'v1-classic-300-tasks': 'absent',
  'v1-classic-events': 'absent',
  'v1-classic-first-visit': 'empty',
  'v1-classic-legacy-inline': 'absent',
  'v1-classic-legacy-no-version': 'absent',
  'v1-classic-legacy-shapes': 'absent',
  'v1-classic-long-urls': 'absent',
  'v1-classic-shared-files': 'absent',
  'v1-classic-unknown-fields': 'absent',
  'v1-inline-legacy': 'absent',
  'v1-inline-near-quota': 'absent',
  'v1-inline-odd-shapes': 'absent',
  'v2-classic-edited': 'schema2',
  'v2-events': 'schema2',
  'v2-future': 'newer',
  'v2-future-values': 'absent',
  'v2-perm-items': 'absent',
  'v2-task-dates': 'schema2',
  'v2-themes': 'absent',
  [`${CORRUPT}: truncated JSON`]: 'unreadable',
  [`${CORRUPT}: not JSON at all`]: 'unreadable',
  [`${CORRUPT}: a JSON object`]: 'unreadable',
  [`${CORRUPT}: a JSON string`]: 'unreadable',
  [`${CORRUPT}: JSON null`]: 'unreadable',
  [`${CORRUPT}: the empty string`]: 'absent', // '' is an empty list, and its `base` holds noFirstVisit: a profile with keys
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every seedable fixture and every corrupt case, listed from the folder: `{ name, local, files, t0 }`. */
function listProfiles() {
  const out = [];
  for (const file of fs.readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const json = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, file), 'utf8'));
    const name = file.replace(/\.json$/, '');
    if (name === CORRUPT) {
      for (const c of json.cases) out.push({ name: `${CORRUPT}: ${c.name}`, local: { ...json.base, 'hw.tasks': c.raw }, files: [], t0: undefined });
    } else if (isObj(json.local)) {
      out.push({ name, local: json.local, files: json.files ?? [], t0: json.t0 });
    }
  }
  return out;
}

const PROFILES = listProfiles();

/** What `seed()` stores for a value: a string as it is, anything else through JSON.stringify. */
const storedText = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
/** The seed's own facts (never the app's): the stored list text, whether it is readable, and its items. */
function factsOf(local) {
  const text = local['hw.tasks'] === undefined || local['hw.tasks'] === null ? null : storedText(local['hw.tasks']);
  let readable = true;
  let list = [];
  if (text !== null && text !== '') {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) list = parsed;
      else readable = false;
    } catch {
      readable = false;
    }
  }
  const keys = Object.keys(local).filter((k) => local[k] !== null && local[k] !== undefined);
  return { text, readable, list, keys, schema: local['hw.schema'] === undefined ? null : storedText(local['hw.schema']) };
}

/** The table's row for a seed. */
function rowOf(local) {
  const f = factsOf(local);
  if (f.schema !== null && f.schema !== '2') return 'newer';
  if (!f.readable) return 'unreadable';
  if (f.schema === '2') return 'schema2';
  return f.keys.some((k) => isBackedUpKey(k) && !NOT_COUNTED_KEYS.includes(k)) ? 'absent' : 'empty';
}

const T = '\\d+';
const ADDED = (key) => `localStorage key added: ${key}`;
const RECORD = (re) => new RegExp(`^masterProcrastinator record added: files/${re}$`);
const SHADOW = RECORD(`b_shadow_${T}`);
const PRE2 = RECORD(`b_pre2_${T}`);
const PRERELEASE = RECORD(`b_prerelease_${T}`);

/** Row -> `required` (each must match at least one line; `once`: exactly one) and `allowed` (every other line must match one of these). */
const TABLE = Object.freeze({
  absent: { required: [ADDED('hw.schema'), ADDED('mp.lastBackupBuild'), ADDED('mp.lastBackupVersion'), { re: PRE2, once: true }], allowed: [ADDED('mp.lockGen'), SHADOW] },
  empty: { required: [ADDED('hw.schema'), ADDED('mp.lastBackupBuild'), ADDED('mp.lastBackupVersion'), { re: SHADOW, once: true }], allowed: [ADDED('mp.lockGen')] },
  schema2: { required: [ADDED('mp.lastBackupBuild'), ADDED('mp.lastBackupVersion'), { re: PRERELEASE, once: true }], allowed: [ADDED('mp.lockGen'), SHADOW] },
  unreadable: { required: [], allowed: [] },
  newer: { required: [], allowed: [] },
});

/** What follows from the seed alone, for the rows that write: what a row allows or requires on top of the table. */
function modifiers(local) {
  const f = factsOf(local);
  const required = [];
  const allowed = [];
  const text = f.text ?? '';
  const raw = (k) => (local[k] === undefined || local[k] === null ? null : storedText(local[k]));
  if (f.list.length > 0 && raw('hw.tasksSeal') === null) required.push(ADDED('hw.tasksSeal')); // a list without a seal is sealed by the load
  if (/"f_[a-z0-9]+"/.test(text)) {
    if (raw('mp.protectedFiles') === null) required.push(ADDED('mp.protectedFiles'));
    else allowed.push('localStorage key changed: mp.protectedFiles');
  }
  if (/"(dataURL|iconDataURL)"/.test(text)) {
    required.push('localStorage key changed: hw.tasks');
    required.push({ re: RECORD('f_[a-z0-9]+'), atLeast: 1 });
    allowed.push(RECORD('f_[a-z0-9]+'));
  }
  if (raw('hw.tasksSealBroken') !== null) allowed.push('localStorage key removed: hw.tasksSealBroken');
  if (raw('mp.pendingDeletes') !== null && raw('mp.pendingDeletes') !== '[]') {
    allowed.push('localStorage key changed: mp.pendingDeletes', 'localStorage key changed: mp.protectedFiles', /^masterProcrastinator record removed: files\/f_[a-z0-9]+$/);
  }
  return { required, allowed };
}

const normalize = (line) => line.replace(/\d{10,}/g, '<t>');
const matches = (line, pat) => (pat instanceof RegExp ? pat.test(line.replace(/<t>/g, '1234567890123')) : pat === line);
const patOf = (p) => (p !== null && typeof p === 'object' && !(p instanceof RegExp) ? p.re : p);

/** The problems of an observed diff against a row and the seed's modifiers: `[]` when it is what the table says. */
function problemsOf(row, lines, local) {
  const t = TABLE[row];
  const mod = modifiers(local);
  const problems = [];
  const required = row === 'unreadable' || row === 'newer' ? [] : [...t.required, ...mod.required];
  const allowed = row === 'unreadable' || row === 'newer' ? [] : [...t.allowed, ...mod.allowed, ...required.map(patOf)];
  for (const line of lines) {
    if (!allowed.some((p) => matches(line, p))) problems.push(`unexpected: ${line}`);
  }
  for (const req of required) {
    const pat = patOf(req);
    const hits = lines.filter((l) => matches(l, pat)).length;
    if (req.once === true ? hits !== 1 : hits < (req.atLeast ?? 1)) problems.push(`required ${req.once === true ? 'exactly once' : 'at least once'}: ${String(pat)} (seen ${hits})`);
  }
  return problems;
}

/** The origin's storage on a page of its own (a blank page of the origin, closed again). */
async function snapshotOf(context) {
  const probe = await context.newPage();
  const pattern = `**${SEED_URL}`;
  await probe.route(pattern, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>snapshot</title>' }));
  try {
    await probe.goto(SEED_URL);
    return await snapshot(probe);
  } finally {
    await probe.close();
  }
}

async function seedProfile(page, context, profile, { without = [] } = {}) {
  if (profile.t0 !== undefined) await context.clock.install({ time: profile.t0 });
  const local = Object.fromEntries(Object.entries(profile.local).filter(([k]) => !without.includes(k)));
  await seed(page, { local, files: profile.files });
  return local;
}

const kindsIn = (snap) => (snap.db?.records ?? []).map((r) => /^b_([a-z0-9]+)_/.exec(String(r.id))?.[1]).filter(Boolean);

/** Every check of one visit of the root on a seeded profile, for the given row. */
async function checkVisit(page, context, profile, local, row) {
  const before = await snapshotOf(context);
  await page.goto(REAL_URL);
  expect(await waitBooted(page), `${profile.name}: boots`).toBe('ready');
  const facts = factsOf(local);

  if (row === 'unreadable' || row === 'newer') {
    await storeIdle(page);
    // nothing is due on a read-only store: the store's one-second debounce for the `shadow` copy and the first-load steps would land inside this second
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1000)));
    const after = await snapshotOf(context);
    expect(isolationDiff(before, after), `${profile.name}: a read-only first load writes nothing`).toEqual([]);
    const notice = page.locator('#notices [data-notice="read-only"]');
    await expect(notice, `${profile.name}: the read-only notice`).toBeVisible();
    if (row === 'unreadable') {
      await expect(notice.getByRole('button', { name: 'Export raw data', exact: true })).toBeVisible();
      expect((await readLocal(page, ['hw.tasks']))['hw.tasks'], `${profile.name}: hw.tasks byte for byte`).toBe(facts.text);
    } else {
      await expect(notice.getByRole('button', { name: 'Reload', exact: true })).toBeVisible();
      await expect(notice.locator('.notice-text')).toContainText('Reload this page to update');
      expect((await readLocal(page, ['hw.schema']))['hw.schema']).toBe(facts.schema);
    }
    expect(kindsIn(after), `${profile.name}: no backup record`).toEqual([]);
    expect(after.local.map(([k]) => k)).not.toContain('mp.lastBackupBuild');
    return;
  }

  // a writing row: the diff reaches the table's state (the load's writes are asynchronous: poll, then check the state stays)
  let lines = [];
  await expect.poll(async () => {
    await storeIdle(page);
    lines = isolationDiff(before, await snapshotOf(context)).map(normalize);
    return problemsOf(row, lines, local);
  }, { message: `${profile.name}: the first load's writes`, timeout: 15_000 }).toEqual([]);
  await storeIdle(page);
  const after = await snapshotOf(context);
  expect(problemsOf(row, isolationDiff(before, after).map(normalize), local), `${profile.name}: still the table's state`).toEqual([]);

  const byKey = new Map(after.local);
  const stamp = stampOf();
  if (row !== 'schema2') expect(byKey.get('hw.schema'), `${profile.name}: hw.schema`).toBe('2');
  else expect(byKey.get('hw.schema')).toBe('2');
  expect(byKey.get('mp.lastBackupBuild'), `${profile.name}: this build`).toBe(stamp.build);
  expect(byKey.get('mp.lastBackupVersion'), `${profile.name}: this version`).toBe(stamp.version);
  const kinds = kindsIn(after);
  const count = (k) => kinds.filter((x) => x === k).length;
  if (row === 'absent') {
    expect(count('pre2'), `${profile.name}: one pre2`).toBe(1);
    expect(count('prerelease'), `${profile.name}: pre2 is this build's prerelease`).toBe(0);
    expect(count('daily'), `${profile.name}: no daily on the day of the pre2`).toBe(0);
  } else if (row === 'empty') {
    expect(kinds.filter((k) => k !== 'shadow'), `${profile.name}: no backup of nothing`).toEqual([]);
  } else {
    expect(count('pre2'), `${profile.name}: no pre2 on a migrated profile`).toBe(0);
    expect(count('prerelease')).toBe(1);
    expect(count('daily')).toBe(0);
  }

  // the items show: the stored list's views (the first load of an inline profile rewrites the list, so the counts are the seed's), sorted into the
  // sections at the page's own clock (v1.4.0: `t0` where the fixture has one, else the real one, so no fixture's event goes over under the assertion)
  const now = await page.evaluate(() => Date.now());
  const views = listView(facts.list);
  const past = views.filter((v) => isPastEvent(v, now)).length;
  const completed = views.filter((v) => v.completed === true && v.kind !== 'event').length;
  const active = countsOf(views, now).active;
  expect(active + completed + past, `${profile.name}: every item is in one section`).toBe(views.length);
  await expect(page.locator('#active-count'), `${profile.name}: Active`).toHaveText(String(active));
  await expect(completedSummary(page), `${profile.name}: Completed`).toHaveText(`Completed (${completed})`);
  await expect(pastSummary(page), `${profile.name}: Past`).toHaveText(`Past & dismissed events (${past})`);
  await expect(page.locator('#notices [data-notice="read-only"]')).toHaveCount(0);
}

test('S9. every fixture and case has a row of the table, and the row follows from the seed', () => {
  const names = PROFILES.map((p) => p.name);
  expect(names.filter((n) => !(n in ROW_OF)), 'a fixture or case without a row').toEqual([]);
  expect(Object.keys(ROW_OF).filter((n) => !names.includes(n)), 'a row without a fixture or case').toEqual([]);
  for (const p of PROFILES) expect(rowOf(p.local), p.name).toBe(ROW_OF[p.name]);
  expect(PROFILES.filter((p) => !p.name.startsWith(CORRUPT)).length, 'the seedable fixtures listed today').toBe(29);
  expect(PROFILES.filter((p) => p.name.startsWith(CORRUPT)).length, 'the corrupt cases').toBe(6);
});

for (const profile of PROFILES) {
  const row = ROW_OF[profile.name] ?? 'unknown';
  const stored = profile.local[KEY] === undefined ? null : storedText(profile.local[KEY]);
  const asIs = stored === '1';
  test(`S9. ${profile.name}${asIs ? ' (with mp.classic left out of the seed)' : ''}: the first real load, row ${row}`, async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
    const local = await seedProfile(page, context, profile, { without: [KEY] }); // the key would send the root to /v1/ (run as it is below)
    expect(rowOf(local)).toBe(row);
    await checkVisit(page, context, profile, local, row);
  });

  if (asIs) {
    test(`S9. ${profile.name} (as it is, mp.classic '1'): the root lands on /v1/ and the visit writes nothing`, async ({ page, context }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'desktop only (the brief)');
      await seedProfile(page, context, profile);
      const before = await snapshotOf(context);
      expect(new Map(before.local).get(KEY)).toBe('1');
      // /v1/ answered once by a static page, so the diff measures only the root's own visit (S1's method)
      await page.route('**/v1/', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>v1 stub</title><p>stub</p>' }), { times: 1 });
      await page.goto(REAL_URL);
      await page.waitForURL((u) => u.pathname === V1_URL);
      await expect(page).toHaveTitle('v1 stub');
      expect(isolationDiff(before, await snapshotOf(context)), 'the root visit wrote nothing').toEqual([]);
    });
  }
}
