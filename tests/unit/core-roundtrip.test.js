// tests/unit/core-roundtrip.test.js (v1.2.4, part 5, roadmap section 7 v1.2.4 tests 1, 2 and 16 "on every fixture"): the round trip v1 -> v2 -> classic
// edit -> v2 on every fixture of tests/fixtures (v1-* and v2-*), over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), with
// classic 1.1's own load and commit acting on the same storage (`classicCommit`, which runs js/store.js in a vm).
//
// For each corpus entry: (1) a v2 store loads with the hooks of `createFirstLoad`, (2) `moveInlineFiles` runs, (3) classic retitles the first
// object item that has a string id through `patchTaskItem` and commits, (4) a second v2 store (the same build) loads. The expectation of an entry
// comes from the corpus table below (written out, chosen from the entry's seeded `hw.schema`, its list and its keys), never from what the run did:
//
//   'pre2'          exactly one first-load backup, a `pre2` whose blob holds the backed-up keys exactly as seeded; `hw.schema` is '2' after both loads;
//                   the build keys are written; the second load takes no backup of the first-load kinds
//   'prerelease'    seeded with `hw.schema` '2' and no `b_pre2` record (already migrated by S alone): no `pre2`, exactly one `prerelease` on the first
//                   load (whose blob holds the seeded keys byte for byte), none on the second
//   'empty'         a profile with no key a backup would hold: no first-load backup, `hw.schema` '2', the build keys written, the store is ready
//   'unreadable'    the list is present, not '' and does not parse to an array: read-only, no hook ran: no backup, no write at all
//   'schema-newer'  `hw.schema` other than ''/'2': read-only, no backup, no write at all
//
// Every item that is neither moved nor edited keeps its JSON through all three steps (an item that held a reserved key, `__proto__`, `constructor`
// or `prototype`, at any depth is compared with its seeded form read through `parseJSON` once v2 has written the list: v1.2.3's decision, roadmap
// section 4.2; before any v2 write and in the `pre2` blob the check stays byte for byte). Every other seeded key (settings, tiles, themes, unknown
// `mp.*` keys) is stored byte for byte at the end.
//
// The moved items: the expectation is derived from the seeded item by `expectedMoved` (every inline entry replaced by `{ id, name, type }` at the same
// index, the icon's three legacy keys by `iconId`), and `MOVES` counts the moves of the inline fixtures by hand (M4-1).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): `hw.schema` written over a 'schema-newer'
// profile (the store's in-lock check and the hooks' guard both removed); the inline move rewriting an item that holds no inline data (the store's
// `moveInlineItem` normalizing every item through `patchItem`); a `pre2` that drops a key (`noFirstVisit`); `casPatch` dropping the matched inline entries and `casPatch` never patching (M4-1).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicCommit, finish, item, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { moveInlineFiles } from '../../src/core/inline.js';
import { createFirstLoad } from '../../src/core/migrate.js';
import { holdsInlineData, isObj, parseJSON } from '../../src/core/schema.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures');
const BUILD = 'build-rt';
const APP = '1.3.0';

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

// ---------------------------------------------------------------------------------------------------------------------------------
// The corpus
// ---------------------------------------------------------------------------------------------------------------------------------

/** A fixture's `local` object as storage holds it (a value that is not a string is JSON.stringified, as tests/helpers/seed.js does). */
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));

/** The fixtures with no `local` object, no list of items and no corrupt cases: nothing to seed, and why (a new fixture is never skipped silently). */
const NOTHING_TO_SEED = {
  'v1-hostile-themes.json': 'hostile theme values only: no list and no local object',
  'v2-perm-settings.json': 'settings and tiles cases, not seedable: no list',
};

/**
 * The expectation of a fixture seeded as it is, when it is not 'pre2' (the default for a profile that holds a key a backup would hold and no
 * `hw.schema`). Written out from what each fixture seeds.
 */
const AS_SEEDED = {
  'v1-classic-first-visit.json': 'empty', // local: {} (nothing at all)
  'v2-classic-edited.json': 'prerelease', // hw.schema '2' and no b_pre2 record
  'v2-events.json': 'prerelease', // hw.schema '2' and no b_pre2 record, as v2-classic-edited
  'v2-task-dates.json': 'prerelease', // hw.schema '2' and no b_pre2 record, as v2-events
  'v2-future.json': 'schema-newer', // hw.schema '3'
};

/** The cases of v1-classic-corrupt-tasks.json: the first five hold a string that does not parse to an array, the empty string is an empty list. */
const CORRUPT = {
  'truncated JSON': 'unreadable',
  'not JSON at all': 'unreadable',
  'a JSON object': 'unreadable',
  'a JSON string': 'unreadable',
  'JSON null': 'unreadable',
  'the empty string': 'pre2',
};

const fixtureFiles = fs.readdirSync(FIXTURES).filter((f) => /^v[12]-.*\.json$/.test(f)).sort();
const readFixture = (file) => JSON.parse(fs.readFileSync(`${FIXTURES}/${file}`, 'utf8'));

/** [{ name, file, local, expect }] for every fixture: seeded as it is, its item list alone (sealed), and each corrupt case over its base. */
function buildCorpus() {
  const corpus = [];
  const covered = new Set();
  for (const file of fixtureFiles) {
    const data = readFixture(file);
    if (file === 'v1-classic-corrupt-tasks.json') {
      covered.add(file);
      assert.deepEqual(data.cases.map((c) => c.name), Object.keys(CORRUPT), 'the corrupt cases are the ones the table knows');
      for (const c of data.cases) corpus.push({ name: `${file}: ${c.name}`, file, local: { ...asStored(data.base), 'hw.tasks': c.raw }, expect: CORRUPT[c.name] });
      continue;
    }
    if (isObj(data.local)) {
      covered.add(file);
      corpus.push({ name: `${file} (as seeded)`, file, local: asStored(data.local), expect: AS_SEEDED[file] ?? 'pre2' });
    }
    const items = isObj(data.local) && Array.isArray(data.local['hw.tasks']) ? data.local['hw.tasks'] : Array.isArray(data.tasks) ? data.tasks : null;
    if (items !== null && items.length > 0) {
      covered.add(file);
      corpus.push({ name: `${file} (items alone)`, file, local: sealedLocal(items), expect: 'pre2' });
    }
    if (!covered.has(file)) assert.ok(Object.hasOwn(NOTHING_TO_SEED, file), `${file}: has nothing to seed and is not in NOTHING_TO_SEED`);
  }
  for (const file of Object.keys(NOTHING_TO_SEED)) assert.ok(fixtureFiles.includes(file), `${file} is in NOTHING_TO_SEED and is not a fixture`);
  return corpus;
}

const corpus = buildCorpus();

/** How many items of the seeded list the move moves, written out from the fixtures (so a derivation that finds none can't pass for a move that does nothing). */
const MOVES = {
  'v1-inline-legacy.json (as seeded)': 4, // t_leg_1 to t_leg_4
  'v1-classic-legacy-inline.json (as seeded)': 2,
  'v1-inline-near-quota.json (as seeded)': 3,
  'v1-inline-odd-shapes.json (as seeded)': 1, // t_odd_1 only: t_odd_2 has no icon data, t_odd_3's iconDataURL is ''
};


// ---------------------------------------------------------------------------------------------------------------------------------
// The round trip
// ---------------------------------------------------------------------------------------------------------------------------------

/** The keys a `pre2` backup holds: written out here (roadmap section 4.9), not asked of the module. */
const NOT_BACKED_UP = ['mp.reminders.device', 'mp.pendingDeletes', 'mp.protectedFiles', 'mp.cleanupCandidates', 'mp.lockGen'];
const backedUp = (k) => k.startsWith('hw.') || k === 'noFirstVisit' || k === 'lastLoadedVersion' || (k.startsWith('mp.') && !NOT_BACKED_UP.includes(k));
/** The keys this test lets change: the list and what writes it, the markers, the first-load keys and the file-lifetime keys. */
const MAY_CHANGE = [
  'hw.tasks', 'hw.tasksSeal', 'hw.tasksSealBroken', 'mp.sealBrokenHandled', 'hw.schema', 'mp.lastBackupBuild', 'mp.lastBackupVersion', 'mp.lockGen',
  'mp.protectedFiles', 'mp.pendingDeletes',
];
const HAS_RESERVED = /"(?:__proto__|constructor|prototype)"\s*:/;

/** The classic edit: retitle the first object item that has a string id, through classic's own `patchTaskItem`. */
const CLASSIC_EDIT = `(list) => {
  const i = list.findIndex((t) => t && typeof t === 'object' && typeof t.id === 'string');
  if (i < 0) return null;
  list[i] = patchTaskItem(list[i], { title: 'classic edit' }, { stamp: true });
  return list;
}`;

const kindKeys = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const firstLoadKeys = (w) => w.backupKeys().filter((k) => /^b_(pre2|prerelease|daily)_/.test(k));
const writesOf = (w) => w.origin.log.filter((e) => e.tab !== null);

function boot(w, label) {
  const t = w.tab(label, { app: APP, build: BUILD });
  stores.push(t.store);
  const fl = createFirstLoad({ app: APP, build: BUILD });
  return {
    ...t,
    fl,
    async load() {
      const st = await finish(t.store.load({ backups: fl.backups, migrate: fl.migrate }), 400);
      await finish(t.store.idle(), 6000);
      return st;
    },
  };
}

function counter() {
  let n = 0;
  return () => `f_rt${++n}`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// What the move must have done to a seeded item (written out from the roadmap's rules, derived from the seed, never from the run)
// ---------------------------------------------------------------------------------------------------------------------------------

const REF_ID = /^f_rt\d+$/;
const isNonEmptyString = (v) => typeof v === 'string' && v !== '';
/** An icon that is inline data: no `iconId`, a truthy `iconDataURL` (roadmap section 4.4). */
const seededInlineIcon = (t) => !t.iconId && !!t.iconDataURL;
/** An attachment entry that is inline data: an object with a truthy `dataURL` and a falsy `id`. */
const seededInlineEntry = (a) => isObj(a) && !!a.dataURL && !a.id;
/** Whether a data URL decodes: a comma, and base64 that `atob` takes or percent escapes that are all two hex digits. */
function decodes(dataURL) {
  if (typeof dataURL !== 'string') return false;
  const comma = dataURL.indexOf(',');
  if (comma < 0) return false;
  const data = dataURL.slice(comma + 1);
  if (dataURL.slice(0, comma).includes('base64')) {
    try {
      atob(data);
      return true;
    } catch {
      return false;
    }
  }
  return !/%(?![0-9a-fA-F]{2})/.test(data);
}
/** The type of a data URL's header: the `:(.*?);` group, else `application/octet-stream`. */
const mimeOf = (dataURL) => /:([^\n\r\u2028\u2029]*?);/.exec(dataURL.slice(0, dataURL.indexOf(',')))?.[1] ?? 'application/octet-stream';

/** Whether the move is expected to move a seeded item: an object that holds inline data and whose every data URL decodes. */
function expectedToMove(t) {
  if (!isObj(t) || typeof t.id !== 'string') return false;
  const entries = Array.isArray(t.attachments) ? t.attachments.filter(seededInlineEntry) : [];
  if (!seededInlineIcon(t) && entries.length === 0) return false;
  return (!seededInlineIcon(t) || decodes(t.iconDataURL)) && entries.every((a) => decodes(a.dataURL));
}

/**
 * The seeded item as it must be once moved, every new file id written as the string '<f>': each inline entry replaced by `{ id, name, type }` at
 * its index (the name `'file'` and the header's type when it had none), the icon's three legacy keys replaced by `iconId`, an entry with neither
 * `id` nor `dataURL` dropped as classic's normalizer does, every other entry and key as seeded.
 */
function expectedMoved(seeded, seededRaw) {
  const t = HAS_RESERVED.test(seededRaw) ? parseJSON(seededRaw) : JSON.parse(seededRaw);
  const out = { ...t };
  if (seededInlineIcon(t)) {
    delete out.iconDataURL;
    delete out.iconName;
    delete out.iconType;
    out.iconId = '<f>';
  }
  if (Array.isArray(t.attachments) && t.attachments.some(seededInlineEntry)) {
    out.attachments = [];
    for (const a of t.attachments) {
      if (!isObj(a)) out.attachments.push(a);
      else if (seededInlineEntry(a)) out.attachments.push({ id: '<f>', name: isNonEmptyString(a.name) ? a.name : 'file', type: isNonEmptyString(a.type) ? a.type : mimeOf(a.dataURL) });
      else if (a.dataURL) out.attachments.push(a);
      else if (a.id) {
        const ref = { id: a.id };
        if (a.name !== undefined) ref.name = a.name;
        if (a.type !== undefined) ref.type = a.type;
        out.attachments.push(ref);
      }
    }
  }
  return out;
}

/** A stored item with its move-made file ids (f_rt1, f_rt2, ...) written as '<f>', so it compares with `expectedMoved`. */
function withPlaceholders(t) {
  const out = { ...t };
  if (typeof out.iconId === 'string' && REF_ID.test(out.iconId)) out.iconId = '<f>';
  if (Array.isArray(out.attachments)) out.attachments = out.attachments.map((a) => (isObj(a) && typeof a.id === 'string' && REF_ID.test(a.id) ? { ...a, id: '<f>' } : a));
  return out;
}

describe('the corpus is every fixture', () => {
  test('every v1-* and v2-* fixture is seeded as it is, as its item list alone, as corrupt cases, or listed with its reason', () => {
    assert.ok(corpus.length >= 60, `${corpus.length} entries`);
    const files = new Set(corpus.map((e) => e.file));
    for (const f of fixtureFiles) assert.ok(files.has(f) || Object.hasOwn(NOTHING_TO_SEED, f), f);
  });
});

describe('round trips: v2 load, the move, a classic edit, a second v2 load (every fixture)', () => {
  for (const entry of corpus) {
    test(entry.name, async () => {
      const seeded = entry.local;
      const w = storeWorld({ initial: seeded });
      const seededList = Object.hasOwn(seeded, 'hw.tasks') ? seeded['hw.tasks'] : null;
      const seededItems = (() => {
        try {
          const v = JSON.parse(seededList ?? '[]');
          return Array.isArray(v) ? v : null;
        } catch {
          return null;
        }
      })();

      // 1. the first v2 load
      const a = boot(w, 'A');
      const st1 = await a.load();

      if (entry.expect === 'unreadable' || entry.expect === 'schema-newer') {
        assert.equal(st1.phase, 'read-only', entry.name);
        assert.equal(st1.readOnly, entry.expect);
        assert.deepEqual(writesOf(w), [], 'no write at all');
        assert.deepEqual(w.backupKeys(), [], 'no backup');
        assert.equal(w.read('hw.schema'), seeded['hw.schema'] ?? null, 'hw.schema is as seeded');
        const move = await moveInlineFiles(a.store, { newId: counter() });
        assert.deepEqual(move, { status: 'skipped', reason: 'not-ready' });
        const b = boot(w, 'B'); // a second store sees the same
        const st2 = await b.load();
        assert.equal(st2.phase, 'read-only');
        assert.deepEqual(writesOf(w), []);
        assert.deepEqual(w.backupKeys(), []);
        assert.deepEqual(Object.fromEntries(w.origin.map), seeded, 'storage is byte for byte what was seeded');
        return;
      }

      assert.equal(st1.phase, 'ready', `${entry.name}: ${JSON.stringify(st1.readOnly ?? null)}`);
      // the first-load backups, as the entry's expectation says
      const seededBacked = Object.fromEntries(Object.entries(seeded).filter(([k]) => backedUp(k)));
      if (entry.expect === 'pre2') {
        assert.equal(kindKeys(w, 'pre2').length, 1, 'exactly one pre2');
        assert.equal(firstLoadKeys(w).length, 1, 'and no other first-load backup');
        assert.deepEqual(await w.blobKeys(kindKeys(w, 'pre2')[0]), seededBacked, 'the pre2 blob holds the backed-up keys exactly as seeded');
        assert.equal(w.read('hw.schema'), '2');
      } else if (entry.expect === 'prerelease') {
        assert.equal(kindKeys(w, 'pre2').length, 0, 'no pre2: already migrated by hw.schema alone');
        assert.equal(kindKeys(w, 'prerelease').length, 1, 'exactly one prerelease');
        assert.equal(firstLoadKeys(w).length, 1);
        assert.deepEqual(await w.blobKeys(kindKeys(w, 'prerelease')[0]), seededBacked, 'the prerelease blob holds the seeded keys byte for byte');
        assert.equal(w.read('hw.schema'), '2');
      } else {
        assert.equal(entry.expect, 'empty');
        assert.deepEqual(firstLoadKeys(w), [], 'an empty profile takes no first-load backup');
        assert.equal(w.read('hw.schema'), '2');
      }
      assert.equal(w.read('mp.lastBackupBuild'), BUILD);
      assert.equal(w.read('mp.lastBackupVersion'), APP);
      const firstLoadBackups = firstLoadKeys(w);

      // 2. the move
      const before = w.read('hw.tasks');
      const move = await finish(moveInlineFiles(a.store, { newId: counter() }), 400);
      await finish(a.store.idle(), 6000);
      assert.ok(['done', 'ended', 'none'].includes(move.status), move.status);
      const afterMove = w.read('hw.tasks');
      if (move.status === 'none') assert.equal(afterMove, before, 'nothing to move: the list is not rewritten');
      const wantMoved = (seededItems ?? []).filter(expectedToMove).map((t) => t.id);
      if (Object.hasOwn(MOVES, entry.name)) assert.equal(wantMoved.length, MOVES[entry.name], 'the table counts the seeded items that move');
      assert.deepEqual(move.moved ?? [], wantMoved, 'the items the move moved are the seeded items that hold inline data that decodes');
      await finish(a.store.close(), 120000);

      // 3. the classic edit
      await classicCommit(w, CLASSIC_EDIT);

      // 4. the second v2 load
      const b = boot(w, 'B');
      const st2 = await b.load();
      assert.equal(st2.phase, 'ready');
      if (entry.expect === 'empty') {
        // the first load took no backup of any kind (nothing to back up), so the second load, whose profile now holds keys, may take that day's
        // daily; it takes neither a pre2 nor a prerelease
        assert.deepEqual(firstLoadKeys(w).filter((k) => !k.startsWith('b_daily_')), [], 'no pre2 and no prerelease');
        assert.ok(firstLoadKeys(w).length <= 1);
      } else {
        assert.deepEqual(firstLoadKeys(w), firstLoadBackups, 'the second load takes no first-load backup');
      }
      assert.equal(w.read('hw.schema'), '2');
      assert.equal(kindKeys(w, 'pre2').length, entry.expect === 'pre2' ? 1 : 0);

      // the items
      if (seededItems !== null && seededItems.length > 0) {
        const stored = JSON.parse(w.read('hw.tasks'));
        assert.equal(stored.length, seededItems.length, 'no item is added or dropped');
        const editedAt = seededItems.findIndex((t) => isObj(t) && typeof t.id === 'string');
        const views = b.store.tasks().views;
        const wrote = w.read('hw.tasks') !== seededList; // v2 or classic has written the list
        seededItems.forEach((seededItem, i) => {
          const was = JSON.stringify(seededItem);
          const now = stored[i];
          if (i === editedAt) assert.equal(now.title, 'classic edit', 'classic\'s edit is in the list');
          if (expectedToMove(seededItem)) {
            // moved: the seeded item with each inline entry replaced by { id, name, type } at its index and the icon's legacy keys by iconId
            const want = expectedMoved(seededItem, was);
            const got = withPlaceholders(now);
            if (i === editedAt) {
              // classic retitled this one after the move: everything else of it is as the move left it
              for (const o of [want, got]) {
                delete o.title;
                delete o.updatedAt;
              }
            }
            assert.deepEqual(got, want, `item ${i} is the seeded item with its inline entries replaced by references`);
            assert.equal(holdsInlineData(now), false, `item ${i} holds no inline data`);
            return;
          }
          if (i === editedAt) return;
          const expected = wrote && HAS_RESERVED.test(was) ? JSON.stringify(parseJSON(was)) : was;
          assert.equal(JSON.stringify(now), expected, `item ${i} keeps its JSON`);
        });
        // the move left no record behind: the f_ records it made are exactly the ones the list references
        const refs = new Set();
        for (const t of stored) {
          if (!isObj(t)) continue;
          if (typeof t.iconId === 'string') refs.add(t.iconId);
          for (const att of Array.isArray(t.attachments) ? t.attachments : []) if (isObj(att) && typeof att.id === 'string') refs.add(att.id);
        }
        const made = w.records().map(([k]) => k).filter((k) => /^f_rt\d+$/.test(k)).sort();
        assert.deepEqual(made, [...refs].filter((id) => /^f_rt\d+$/.test(id)).sort(), 'the records the move wrote are the ones the list references');
        // classic's edit shows in the second store's views
        if (editedAt >= 0) assert.ok(views.some((v) => v.title === 'classic edit'), 'classic\'s edit shows in the second store\'s views');
      }

      // every other seeded key is stored byte for byte
      for (const [k, v] of Object.entries(seeded)) {
        if (MAY_CHANGE.includes(k)) continue;
        assert.equal(w.read(k), v, `${k} is stored byte for byte`);
      }
      void LOCK_GEN_KEY;
    });
  }
});

describe('section 7 test 16: v2-future-values.json keeps its unknown values through the load and an unrelated edit', () => {
  test('mp.settings is byte for byte as seeded and the kind: "note" item\'s JSON is unchanged', async () => {
    const fx = readFixture('v2-future-values.json');
    const seeded = asStored(fx.local);
    const w = storeWorld({ initial: seeded });
    const a = boot(w, 'A');
    assert.equal((await a.load()).phase, 'ready');
    const list = JSON.parse(seeded['hw.tasks']);
    const noteItem = list.find((t) => t.kind === 'note');
    assert.ok(noteItem, 'the fixture has an item whose kind is "note"');
    const other = list.find((t) => t.kind !== 'note');
    const result = await finish(a.store.updateItem(other.id, { title: 'unrelated edit' }));
    assert.equal(result.status, 'written');
    assert.equal(w.read('mp.settings'), seeded['mp.settings'], 'mp.settings is byte for byte');
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.equal(JSON.stringify(stored.find((t) => t.id === noteItem.id)), JSON.stringify(noteItem), 'the kind: "note" item is unchanged');
    assert.equal(stored.find((t) => t.id === other.id).title, 'unrelated edit');
  });
});

describe('__proto__ payloads: reserved keys in items (written out)', () => {
  const HOSTILE = '[{"id":"t_h1","title":"one","due":"","description":"","color":"#6d28d9","iconId":null,"attachments":[],"completed":false,"createdAt":1,'
    + '"__proto__":{"polluted":"item"},"constructor":{"prototype":{"polluted":"ctor"}},"prototype":{"polluted":"proto"}},'
    + '{"id":"t_h2","title":"two","due":"","description":"","color":"#6d28d9","iconId":null,"attachments":[{"id":"f_x","name":"x","type":"text/plain","__proto__":{"polluted":"att"}}],'
    + '"completed":false,"createdAt":2}]';

  test('the pre2 blob holds the raw string byte for byte; after an unrelated edit the reserved keys are gone and nothing else changed; Object.prototype is untouched', async () => {
    const seeded = sealedLocal(HOSTILE);
    const w = storeWorld({ initial: { ...seeded, noFirstVisit: 'true' } });
    const a = boot(w, 'A');
    assert.equal((await a.load()).phase, 'ready');
    const [pre2] = kindKeys(w, 'pre2');
    assert.equal((await w.blobKeys(pre2))['hw.tasks'], HOSTILE, 'the pre2 blob holds the raw string');
    assert.equal(w.read('hw.tasks'), HOSTILE, 'the load did not rewrite the list');
    const result = await finish(a.store.updateItem('t_h2', { title: 'two edited' }));
    assert.equal(result.status, 'written');
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.equal(JSON.stringify(stored[0]), '{"id":"t_h1","title":"one","due":"","description":"","color":"#6d28d9","iconId":null,"attachments":[],"completed":false,"createdAt":1}');
    assert.equal(stored[1].title, 'two edited');
    assert.deepEqual(stored[1].attachments, [{ id: 'f_x', name: 'x', type: 'text/plain' }]);
    for (const text of [w.read('hw.tasks')]) assert.doesNotMatch(text, /__proto__|polluted/);
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.polluted, undefined);
  });
});

describe('classicCommit (the helper the round trips use)', () => {
  test('classic 1.1\'s own commit: the edit and its seal land in the origin, written by an outside writer, and a second call sees them', async () => {
    const L = JSON.stringify([item('t_c1', { title: 'one' }), item('t_c2', { title: 'two' })]);
    const w = storeWorld({ initial: sealedLocal(L) });
    const log = [];
    w.origin.tab('T').events.addEventListener('storage', (e) => log.push(e.key));
    const s = await classicCommit(w, `(list) => { list[1] = patchTaskItem(list[1], { title: 'two by classic' }, { stamp: true }); return list; }`);
    const stored = JSON.parse(w.read('hw.tasks'));
    assert.equal(stored[1].title, 'two by classic');
    assert.equal(stored[1].updatedAt, NOW, 'classic stamped the item with the mocked clock');
    assert.match(w.read('hw.tasksSeal'), /^\d+:[0-9a-f]{8}$/);
    assert.ok(s.log.some((e) => e.op === 'set' && e.key === 'hw.tasks'));
    assert.ok(log.includes('hw.tasks'), 'the other tabs got the storage event');
    const second = await classicCommit(w, `(list) => { list[0] = patchTaskItem(list[0], { title: 'one by classic' }); return list; }`);
    assert.ok(second.log.length > 0);
    assert.deepEqual(JSON.parse(w.read('hw.tasks')).map((t) => t.title), ['one by classic', 'two by classic']);
    await assert.rejects(() => classicCommit(w, 5), TypeError);
  });
});
