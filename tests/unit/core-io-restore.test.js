// tests/unit/core-io-restore.test.js (v1.2.5, part 5, brief items 19, 20 and 21 for a restore's record): `createIO`'s `previewRestore`,
// `applyRestore` and `undo` in src/core/io.js, over v1.2.1's fakes with the real adapters (tests/helpers/store-world.js), `mock.timers`
// driving every timer, and classic 1.1's own load (`classicLoad`, `classicCommit`) acting on the same storage.
//
// A store is loaded with the first-load hooks, so a real profile takes its `pre2` first. A backup is either that `pre2` or a raw `b_` record
// seeded with `rawBackup` (the strings a backup of the written-out profile would hold). The expectations are written out here (§4.9's
// restore table, items 19 and 20), never read back from what the code did.
//
// Mutations this file must fail on (shown once in a scratch copy of src/core/io.js, never committed; the Log names them): the active-theme
// existence check removed; the inline move skipped (the dataURLs stay); `changedSince` counted by `updatedAt` (the unstamped edit is
// missed); a "Never" key written; the theme merge letting the local theme win; no `R2`/`R` comparison (the during-puts restore writes);
// the active theme's length check removed (the 201-character case); a malformed backup key parsed as the empty value (the malformed case
// overwrites the local group).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { classicCommit, finish, item, rawBackup, settle, storeWorld } from '../helpers/store-world.js';
import path from 'node:path';
import { REPO_ROOT } from '../helpers/paths.js'; // fixtures are the repository's, not classic's (v1.3.9: classic leaves the root)
import { sealOf, sealedLocal } from '../helpers/seal.js';
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { createIO } from '../../src/core/io.js';
import { moveInlineFiles } from '../../src/core/inline.js';
import { createFirstLoad } from '../../src/core/migrate.js';

const NOW = new Date(2026, 11, 15, 12, 0).getTime();
const DAY = 24 * 3600 * 1000;
const APP = '1.3.0';
const BUILD = 'build-restore';
const FIXTURES = path.join(REPO_ROOT, 'tests', 'fixtures');
const fixture = (name) => JSON.parse(fs.readFileSync(`${FIXTURES}/${name}`, 'utf8'));
const asStored = (local) => Object.fromEntries(Object.entries(local).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
const LEG = fixture('v1-classic-legacy-inline.json');
const THEMES_KEY = 'hw.mp_custom_themes_v1';
const ACTIVE_KEY = 'hw.mp_active_theme_v1';

const typedFiles = (ids, type = 'text/plain') => ids.map((id) => ({ id, blob: new Blob([id], { type }), name: id, type }));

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

/** A world over `local`, with typed records for `files` (ids) and raw backup records seeded. */
const world = (local, files = [], backups = []) => storeWorld({ initial: local, backups: [...typedFiles(files), ...backups] });

function boot(w, label = 'A', { app = APP, build = BUILD } = {}) {
  const t = w.tab(label, { app, build });
  stores.push(t.store);
  const fl = createFirstLoad({ app, build });
  const io = createIO({ store: t.store, local: t.local, app, build });
  return {
    ...t,
    io,
    async load(advanceMs = 400) {
      const st = await finish(t.store.load({ backups: fl.backups, migrate: fl.migrate }), advanceMs);
      await finish(t.store.idle(), 6000);
      return st;
    },
  };
}

const preview = (a, id) => finish(a.io.previewRestore(id));
const apply = (a, plan, opts, advanceMs = 400) => finish(a.io.applyRestore(plan, opts), advanceMs);
async function run(a, id, opts, advanceMs = 400) {
  const p = await preview(a, id);
  assert.equal(p.status, 'ok', JSON.stringify(p));
  return { p, r: await apply(a, p.plan, opts, advanceMs) };
}

const snapshot = (w) => ({ keys: Object.fromEntries(w.origin.map), records: w.records().map(([k]) => k).sort() });
const keysOfKind = (w, kind) => w.backupKeys().filter((k) => k.startsWith(`b_${kind}_`));
const fKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
const readJSON = (w, key) => JSON.parse(w.read(key));
const b64 = (s) => Buffer.from(s).toString('base64');
const textURL = (s, type = 'text/plain') => `data:${type};base64,${b64(s)}`;
const theme = (id, name) => ({ id, name, vars: { '--bg': '#101820' } });
const BACKUP_AT = NOW - 3 * DAY;
const BID = (kind = 'prerestore') => `b_${kind}_${BACKUP_AT}`;
const backupWith = (keys, kind = 'prerestore', fileIds = []) => rawBackup(kind, BACKUP_AT, { keys, fileIds });
const j = (v) => JSON.stringify(v);

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the themes group (item 20 step 7)', () => {
  const NOW_LIST = [item('t_a', { title: 'now' })];
  const THEN_LIST = [item('t_a', { title: 'then' })];
  const localKeys = (active = 'lo') => ({
    ...sealedLocal(NOW_LIST), [THEMES_KEY]: j([theme('cx', 'local cx'), theme('lo', 'local only')]), [ACTIVE_KEY]: active,
  });
  const backupKeys = (active) => ({
    'hw.tasks': j(THEN_LIST), [THEMES_KEY]: j([theme('cx', 'backup cx'), theme('bk', 'backup only')]), ...(active === undefined ? {} : { [ACTIVE_KEY]: active }),
  });
  const setup = async (active, localActive = 'lo') => {
    const w = world(localKeys(localActive), [], [backupWith(backupKeys(active))]);
    const a = boot(w);
    await a.load();
    return { w, a };
  };

  test('with the themes box off the current themes and the active theme stay byte for byte, and the tasks are restored', async () => {
    const { w, a } = await setup('bk');
    const before = { themes: w.read(THEMES_KEY), active: w.read(ACTIVE_KEY) };
    const { p, r } = await run(a, BID());
    assert.equal(p.preview.groups.themes.inBackup, true);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.groups.themes.status, 'off');
    assert.equal(w.read('hw.tasks'), j(THEN_LIST));
    assert.equal(w.read(THEMES_KEY), before.themes);
    assert.equal(w.read(ACTIVE_KEY), before.active);
  });

  test('with it on: merged by id (the backup\'s version wins, local-only themes stay) and the active theme restored when that theme exists', async () => {
    const { w, a } = await setup('bk');
    const p = await preview(a, BID());
    assert.deepEqual(p.preview.groups.themes, { inBackup: true, malformed: false, state: 'ok', replaced: 1, added: 1, activeTheme: true, sizeOk: true });
    const r = await apply(a, p.plan, { themes: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(readJSON(w, THEMES_KEY), [theme('cx', 'backup cx'), theme('lo', 'local only'), theme('bk', 'backup only')]);
    assert.equal(w.read(ACTIVE_KEY), 'bk');
    assert.equal(r.groups.themes.status, 'written');
    assert.equal(r.groups.themes.activeTheme, 'written');
  });

  test('a preset id is restored too; an id no theme has is not (the key stays byte for byte)', async () => {
    {
      const { w, a } = await setup('midnight');
      const r = (await run(a, BID(), { themes: true })).r;
      assert.equal(r.status, 'written');
      assert.equal(w.read(ACTIVE_KEY), 'midnight');
    }
    {
      const { w, a } = await setup('ghost');
      const { p, r } = await run(a, BID(), { themes: true });
      assert.equal(p.preview.groups.themes.activeTheme, false);
      assert.equal(r.status, 'written');
      assert.equal(w.read(ACTIVE_KEY), 'lo');
      assert.equal(r.groups.themes.activeTheme, 'not-restored');
    }
  });

  // (fix loop 1, FX5-7) A restore's result is item 18's shape, `mode` included (v1.3.8's toast reads it), and the themes group carries an
  // `activeTheme` sub-status of its own: 'written', 'noop', 'failed' or 'not-restored' (the Pins list them). Mutation: `mode: 'restore'`
  // removed from the result; `groupResults.themes.activeTheme = 'noop'` removed (the noop case reads undefined).
  test('the result carries mode "restore" and the active theme sub-status: written, noop, failed and not-restored', async () => {
    {
      const { r } = await run((await setup('bk')).a, BID(), { themes: true });
      assert.equal(r.status, 'written', JSON.stringify(r));
      assert.equal(r.mode, 'restore');
      assert.equal(r.undo.mode, 'restore');
      assert.equal(r.groups.themes.activeTheme, 'written');
    }
    {
      // the stored active theme is already the backup's: the themes are merged, the tasks restored, the active theme write is a noop
      const { r } = await run((await setup('bk', 'bk')).a, BID(), { themes: true });
      assert.equal(r.status, 'written', JSON.stringify(r));
      assert.equal(r.mode, 'restore');
      assert.equal(r.groups.themes.activeTheme, 'noop');
    }
    {
      const { w, a } = await setup('bk');
      const p = await preview(a, BID());
      w.origin.failWrites(({ key }) => key === ACTIVE_KEY);
      const r = await apply(a, p.plan, { themes: true });
      assert.equal(r.status, 'partial', JSON.stringify(r));
      assert.equal(r.mode, 'restore');
      assert.equal(r.groups.themes.activeTheme, 'failed');
      assert.equal(r.groups.themes.status, 'failed');
    }
    {
      const { r } = await run((await setup('ghost')).a, BID(), { themes: true });
      assert.equal(r.mode, 'restore');
      assert.equal(r.groups.themes.activeTheme, 'not-restored');
    }
  });

  // (fix loop 1, FX5-9) Each group key's next value is printed in the preview and again in the hold, before anything is written; over
  // GROUP_SIZE_LIMIT (512 KiB) the restore is refused 'size' with the group named. Mutation: the guard's `overLimitGroup` return removed.
  test('a themes value over 512 KiB (a 600,000-character unknown field): the preview says sizeOk false, the apply refuses "size" (themes) with nothing written, and with the box off the tasks are restored', async () => {
    const huge = { ...theme('bk', 'huge'), junk: 'J'.repeat(600000) };
    const w = world(localKeys(), [], [backupWith({ 'hw.tasks': j(THEN_LIST), [THEMES_KEY]: j([huge]), [ACTIVE_KEY]: 'bk' })]);
    const a = boot(w);
    await a.load();
    const p = await preview(a, BID());
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.equal(p.preview.groups.themes.sizeOk, false);
    assert.equal(p.preview.groups.tiles.sizeOk, true);
    assert.equal(p.preview.groups.settings.sizeOk, true);
    const before = snapshot(w);
    const r = await apply(a, p.plan, { themes: true });
    assert.deepEqual({ status: r.status, reason: r.reason, what: r.what }, { status: 'refused', reason: 'size', what: 'themes' }, JSON.stringify(r));
    assert.deepEqual(snapshot(w), before, 'nothing written, no prerestore backup');
    const off = await apply(a, p.plan, {});
    assert.equal(off.status, 'written', JSON.stringify(off));
    assert.equal(w.read('hw.tasks'), j(THEN_LIST));
  });

  // FX5-12 (c) (review C5-3). Mutation: the Undo's `tx.env.local.get(KEYS.activeTheme) !== t.written` check made `false` (the theme chosen
  // after the restore is then overwritten with the one the restore replaced).
  test('FX5-12 (c): the active theme chosen after a restore: the Undo leaves the key as it is and lists it { group, key, why: "changed" }; the rest still reverts', async () => {
    const { w, a } = await setup('bk');
    const tasksBefore = w.read('hw.tasks');
    const { r } = await run(a, BID(), { themes: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(w.read(ACTIVE_KEY), 'bk');
    w.origin.write(ACTIVE_KEY, 'cx'); // another tab: the user picks a third theme
    await settle(300);
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(w.read(ACTIVE_KEY), 'cx', 'the later choice is not overwritten');
    assert.deepEqual(u.kept.filter((k) => k.key === ACTIVE_KEY), [{ group: 'activeTheme', key: ACTIVE_KEY, why: 'changed' }]);
    assert.equal(u.groups.activeTheme.status, 'noop');
    assert.equal(w.read('hw.tasks'), tasksBefore, 'the tasks are back');
  });

  test('a backup active theme of 201 characters naming a backup theme of that id is not restored: no TypeError, the key byte for byte', async () => {
    const long = 'x'.repeat(201);
    const w = world(localKeys(), [], [backupWith({ 'hw.tasks': j(THEN_LIST), [THEMES_KEY]: j([theme(long, 'long id')]), [ACTIVE_KEY]: long })]);
    const a = boot(w);
    await a.load();
    const p = await preview(a, BID());
    assert.equal(p.preview.groups.themes.activeTheme, false);
    let r;
    await assert.doesNotReject(async () => { r = await apply(a, p.plan, { themes: true }); });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(w.read(ACTIVE_KEY), 'lo');
    assert.ok(readJSON(w, THEMES_KEY).some((t) => t.id === long), 'the theme itself is merged');
  });

  test('the Undo of a restore over a stored 201-character active theme puts it back as read (setActiveTheme\'s restore path)', async () => {
    const long = 'y'.repeat(201);
    const { w, a } = await setup('midnight', long);
    const before = { themes: w.read(THEMES_KEY), tasks: w.read('hw.tasks') };
    const { r } = await run(a, BID(), { themes: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(w.read(ACTIVE_KEY), 'midnight');
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(w.read(ACTIVE_KEY), long);
    assert.equal(w.read(THEMES_KEY), before.themes);
    assert.equal(w.read('hw.tasks'), before.tasks);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('inline data in a backup (item 19 "The inline data to move", item 20 step 5)', () => {
  const legWorld = () => world(asStored(LEG.local), []);

  test('restoring a pre2 with inline data, after the local move, leaves no dataURL in hw.tasks and every moved reference has its record with the decoded bytes', async () => {
    const w = legWorld();
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    const moved = await finish(moveInlineFiles(a.store), 2000);
    assert.equal(moved.status, 'done', JSON.stringify(moved));
    assert.equal(a.store.state().inline.count, 0);
    const fBefore = fKeys(w);
    const p = await preview(a, pre2);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.equal(p.preview.tasks.inline, 2);
    assert.equal(p.preview.tasks.inlineKept, 0);
    const r = await apply(a, p.plan, {});
    assert.equal(r.status, 'written', JSON.stringify(r));
    const raw = w.read('hw.tasks');
    assert.equal(raw.includes('dataURL'), false);
    assert.equal(raw.includes('iconDataURL'), false);
    const list = JSON.parse(raw);
    const t1 = list.find((t) => t.id === 't_inline001');
    const t2 = list.find((t) => t.id === 't_inline002');
    assert.equal(typeof t1.iconId, 'string');
    assert.equal(fBefore.includes(t1.iconId), false, 'new ids');
    assert.deepEqual(t1.attachments.map((x) => [x.name, x.type]), [['note.txt', 'text/plain'], ['second.txt', 'text/plain']]);
    const text = async (id) => w.record(id).blob.text();
    assert.equal(await text(t1.attachments[0].id), 'hello inline');
    assert.equal(await text(t1.attachments[1].id), 'second inline');
    assert.equal(await text(t2.attachments[0].id), 'only one');
    assert.deepEqual([...new Uint8Array(await w.record(t1.iconId).blob.arrayBuffer())].slice(0, 4), [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(w.record(t1.iconId).name, 'dot.png');
    assert.equal(w.record(t1.iconId).type, 'image/png');
    assert.equal(keysOfKind(w, 'prerestore').length, 1);
  });

  test('an undecodable data URL does not stop a restore: that item comes back inline byte for byte (inlineKept 1), the decodable one is moved', async () => {
    const bad = item('t_bad', { iconDataURL: 'data:image/png;base64,@@@@', iconName: 'bad.png', iconType: 'image/png' });
    const ok = item('t_ok', { attachments: [{ name: 'ok.txt', type: 'text/plain', dataURL: textURL('fine') }] });
    const w = world(sealedLocal([bad, ok]), []);
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    const moved = await finish(moveInlineFiles(a.store), 2000);
    assert.deepEqual(moved.moved, ['t_ok']);
    assert.equal(moved.failed.length, 1);
    const del = await finish(a.store.deleteItems(['t_bad'], { confirmedInline: ['t_bad'] }));
    assert.equal(del.status, 'written', JSON.stringify(del));
    const p = await preview(a, pre2);
    assert.equal(p.preview.tasks.inline, 1);
    assert.equal(p.preview.tasks.inlineKept, 1);
    const r = await apply(a, p.plan, {});
    assert.equal(r.status, 'written', JSON.stringify(r));
    const list = readJSON(w, 'hw.tasks');
    assert.equal(JSON.stringify(list.find((t) => t.id === 't_bad')), JSON.stringify(bad));
    const okNow = list.find((t) => t.id === 't_ok');
    assert.equal('dataURL' in okNow.attachments[0], false);
    assert.equal(await w.record(okNow.attachments[0].id).blob.text(), 'fine');
  });

  test('a local inline item that is not in the backup is kept (keptInline), at the end, byte for byte; a backup item with its id is left out', async () => {
    const x = item('t_x', { attachments: [{ name: 'x.txt', type: 'text/plain', dataURL: textURL('xx') }] });
    const w = world(sealedLocal([item('t_y', { title: 'local y' }), x]), [], [backupWith({ 'hw.tasks': j([item('t_y', { title: 'backup y' }), item('t_x', { title: 'backup x' }), item('t_z')]) })]);
    const a = boot(w);
    await a.load();
    const { p, r } = await run(a, BID());
    assert.equal(p.preview.tasks.keptInline, 1);
    assert.equal(p.preview.tasks.skippedInline, 1);
    assert.equal(r.status, 'written', JSON.stringify(r));
    const list = readJSON(w, 'hw.tasks');
    assert.deepEqual(list.map((t) => t.id), ['t_y', 't_z', 't_x']);
    assert.equal(JSON.stringify(list[2]), JSON.stringify(x));
    assert.equal(list[0].title, 'backup y');
    assert.deepEqual(r.tasks.counts, { written: 2, keptInline: 1, skippedInline: 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the confirmation counts the items changed since the backup (item 19)', () => {
  test('two edits (one stamped by classic, one by an unstamped sealed 1.1-pair write), an addition and a deletion: changedSince 3, comeBack 1, counted by content', async () => {
    const list = [item('t_a'), item('t_b'), item('t_c'), item('t_d')];
    const w = world(sealedLocal(list), []);
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    await classicCommit(w, `(list) => { list[1] = patchTaskItem(list[1], { title: 'b by classic' }, { stamp: true }); return list; }`);
    await settle(300);
    const now = readJSON(w, 'hw.tasks');
    assert.equal(now[1].title, 'b by classic');
    const edited = now.filter((t) => t.id !== 't_d').map((t) => (t.id === 't_c' ? { ...t, title: 'c unstamped' } : t));
    edited.push(item('t_e'));
    const rawNext = j(edited);
    w.origin.write('hw.tasksSeal', sealOf(rawNext));
    w.origin.write('hw.tasks', rawNext);
    await settle(300);
    assert.equal(a.store.tasks().raw, rawNext, 'the store adopted the sealed write');
    const p = await preview(a, pre2);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.equal(p.preview.tasks.changedSince, 3);
    assert.equal(p.preview.tasks.comeBack, 1);
    assert.equal(p.preview.tasks.count, 4);
    assert.deepEqual(p.preview.local, { readable: true });
    assert.deepEqual(p.preview.backup, { id: pre2, kind: 'pre2', createdAt: Number(pre2.split('_')[2]), app: APP });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a backup group key that is absent or unreadable is not in the backup (item 12, items 19 and 20)', () => {
  const LIST = [item('t_a', { title: 'now' })];
  const LOCAL_TILES = j({ colors: ['#6d28d9'], icons: [] });
  const LOCAL_SETTINGS = j({ view: 'calendar' });
  const LOCAL_THEMES = j([theme('lo', 'local only')]);
  const localAll = () => ({ ...sealedLocal(LIST), [THEMES_KEY]: LOCAL_THEMES, 'mp.tiles': LOCAL_TILES, 'mp.settings': LOCAL_SETTINGS });
  const BACK_TILES = j({ colors: ['#abcdef'], icons: [] });
  const BACK_SETTINGS = j({ view: 'list', defaultColor: '#10b981' });
  const BACK_THEMES = j([theme('bk', 'backup theme')]);

  /** A `prerestore` made by `resetGroup` while `key` was malformed (so the backup holds that string), then a usable local value put back. */
  async function malformedBackup(key, text, backupExtra) {
    const w = world({ ...sealedLocal(LIST), ...backupExtra, [key]: text }, []);
    const a = boot(w);
    await a.load();
    const reset = await finish(a.store.resetGroup(key), 400);
    assert.equal(reset.status, 'written', JSON.stringify(reset));
    const id = keysOfKind(w, 'prerestore')[0];
    assert.equal((await w.blobKeys(id))[key], text);
    // the profile moves on: usable local group values, and a changed list
    for (const [k, v] of Object.entries({ [THEMES_KEY]: LOCAL_THEMES, 'mp.tiles': LOCAL_TILES, 'mp.settings': LOCAL_SETTINGS, [ACTIVE_KEY]: 'soft-light' })) w.set(k, v);
    const next = j([item('t_a', { title: 'edited later' })]);
    w.origin.write('hw.tasksSeal', sealOf(next));
    w.origin.write('hw.tasks', next);
    await settle(300);
    return { w, a, id };
  }

  test('mp.tiles is "[1": the tiles group still restores the defaults from mp.settings; every box ticked restores the tasks and the usable groups, mp.tiles byte for byte', async () => {
    const { w, a, id } = await malformedBackup('mp.tiles', '[1', { [THEMES_KEY]: BACK_THEMES, 'mp.settings': BACK_SETTINGS });
    const p = await preview(a, id);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.equal(p.preview.groups.tiles.inBackup, true, 'mp.settings holds the defaults');
    assert.equal(p.preview.groups.tiles.malformed, true);
    assert.equal(p.preview.groups.settings.inBackup, true);
    assert.equal(p.preview.groups.themes.inBackup, true);
    const r = await apply(a, p.plan, { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(w.read('mp.tiles'), LOCAL_TILES);
    assert.equal(readJSON(w, 'mp.settings').defaultColor, '#10b981');
    assert.equal(readJSON(w, 'mp.settings').view, 'list');
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'now');
    assert.equal(r.groups.tiles.status, 'written');
  });

  test('both tile keys unusable: the tiles group is not in the backup ("not-in-backup"), never checked or written', async () => {
    const { w, a, id } = await malformedBackup('mp.tiles', '[1', { [THEMES_KEY]: BACK_THEMES });
    const p = await preview(a, id);
    assert.deepEqual([p.preview.groups.tiles.inBackup, p.preview.groups.tiles.malformed], [false, true]);
    assert.deepEqual([p.preview.groups.settings.inBackup, p.preview.groups.settings.malformed], [false, false]);
    w.set('mp.tiles', '[local malformed');
    const r = await apply(a, p.plan, { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.groups.tiles.status, 'not-in-backup');
    assert.equal(r.groups.settings.status, 'not-in-backup');
    assert.equal(w.read('mp.tiles'), '[local malformed', 'a local key of a group the backup does not hold is never checked or written');
    assert.equal(w.read('mp.settings'), LOCAL_SETTINGS);
  });

  test('mp.settings is "{": the settings group is not in the backup, the tiles group still restores mp.tiles\' entries, mp.settings byte for byte', async () => {
    const { w, a, id } = await malformedBackup('mp.settings', '{', { [THEMES_KEY]: BACK_THEMES, 'mp.tiles': BACK_TILES });
    const p = await preview(a, id);
    assert.deepEqual([p.preview.groups.settings.inBackup, p.preview.groups.settings.malformed], [false, true]);
    assert.deepEqual([p.preview.groups.tiles.inBackup, p.preview.groups.tiles.colorsAdded], [true, 1]);
    const r = await apply(a, p.plan, { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.groups.settings.status, 'not-in-backup');
    assert.equal(w.read('mp.settings'), LOCAL_SETTINGS);
    assert.deepEqual(readJSON(w, 'mp.tiles').colors, ['#6d28d9', '#abcdef']);
  });

  test('hw.mp_custom_themes_v1 is "x": no theme change and no active-theme restore, the other groups restore', async () => {
    const { w, a, id } = await malformedBackup(THEMES_KEY, 'x', { 'mp.tiles': BACK_TILES, 'mp.settings': BACK_SETTINGS, [ACTIVE_KEY]: 'midnight' });
    const p = await preview(a, id);
    assert.deepEqual([p.preview.groups.themes.inBackup, p.preview.groups.themes.malformed, p.preview.groups.themes.activeTheme], [false, true, false]);
    const r = await apply(a, p.plan, { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.groups.themes.status, 'not-in-backup');
    assert.equal(w.read(THEMES_KEY), LOCAL_THEMES);
    assert.equal(w.read(ACTIVE_KEY), 'soft-light', 'the active theme is not restored with an unusable themes key');
    assert.equal(readJSON(w, 'mp.settings').view, 'list');
  });

  test('odd stored tiles (a duplicate and an 8-digit color): no throw, colors byte for byte and listed in kept, the icons still restored', async () => {
    const odd = j({ colors: ['#11223344', '#6d28d9', '#6d28d9'], icons: [] });
    const w = world({ ...sealedLocal(LIST), 'mp.tiles': odd }, ['f_ceicon01'], [backupWith({ 'hw.tasks': j([item('t_a', { title: 'then' })]), 'mp.tiles': j({ colors: ['#abcdef'], icons: ['f_ceicon01'] }) })]);
    const a = boot(w);
    await a.load();
    const p = await preview(a, BID());
    assert.deepEqual(p.preview.groups.tiles.kept, ['colors']);
    let r;
    await assert.doesNotReject(async () => { r = await apply(a, p.plan, { tiles: true }); });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(r.groups.tiles.kept, ['colors']);
    const tiles = readJSON(w, 'mp.tiles');
    assert.deepEqual(tiles.colors, ['#11223344', '#6d28d9', '#6d28d9']);
    assert.deepEqual(tiles.icons, ['f_ceicon01']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('tiles and defaults, settings, and the "Never" keys (item 20)', () => {
  const LIST = [item('t_a', { title: 'now' })];
  const localSettings = { view: 'list', sort: 'manual', defaultColor: '#000000', particles: { count: 5000, max: 10000 } };
  const backupSettings = {
    view: 'calendar', sort: 'title', defaultColor: '#10b981', defaultIconId: 'f_ceicon01', particles: { count: 100, max: 3000 }, toolbarSearch: 'bogus', futureSetting: 'x',
  };
  const setup = async (extraLocal = {}, backupKeys = {}) => {
    const w = world({ ...sealedLocal(LIST), 'mp.settings': j(localSettings), ...extraLocal }, ['f_ceicon01'], [backupWith({ 'hw.tasks': j([item('t_a', { title: 'then' })]), 'mp.settings': j(backupSettings), ...backupKeys })]);
    const a = boot(w);
    await a.load();
    return { w, a };
  };

  test('the tiles box restores the default color and icon and not the other settings; the settings box the other fields, one by one, not the unknown or invalid ones', async () => {
    {
      const { w, a } = await setup();
      const p = await preview(a, BID());
      assert.deepEqual(p.preview.groups.tiles.defaults, ['defaultColor', 'defaultIconId']);
      assert.deepEqual(p.preview.groups.settings.changes, [
        { field: 'view', value: 'calendar' }, { field: 'particles.count', value: 100 }, { field: 'particles.max', value: 3000 }, { field: 'sort', value: 'title' },
      ]);
      const r = await apply(a, p.plan, { tiles: true });
      assert.equal(r.status, 'written', JSON.stringify(r));
      assert.deepEqual(readJSON(w, 'mp.settings'), { ...localSettings, defaultColor: '#10b981', defaultIconId: 'f_ceicon01' });
      assert.equal(r.groups.settings.status, 'off');
    }
    {
      const { w, a } = await setup();
      const { r } = await run(a, BID(), { settings: true });
      assert.equal(r.status, 'written', JSON.stringify(r));
      const s = readJSON(w, 'mp.settings');
      // Changes on purpose in v1.3.8 (D4-2): a changed particle leaf writes the whole snapshot of what the page shows, so the `on` that
      // this profile never stored (shown: on) is written with count and max.
      assert.deepEqual(s, { view: 'calendar', sort: 'title', defaultColor: '#000000', particles: { count: 100, max: 3000, on: true } });
      assert.equal('futureSetting' in s, false, 'unknown fields of the backup are not restored');
      assert.equal('toolbarSearch' in s, false, 'an invalid value is not restored');
    }
    {
      const { w, a } = await setup();
      const { r } = await run(a, BID(), { tiles: true, settings: true });
      assert.equal(r.status, 'written');
      assert.deepEqual(readJSON(w, 'mp.settings'), { view: 'calendar', sort: 'title', defaultColor: '#10b981', defaultIconId: 'f_ceicon01', particles: { count: 100, max: 3000, on: true } });
    }
  });

  // v1.3.8, D4-2: the restore compares the particle leaves with what the page shows (classic's keys seed what mp.settings doesn't store).
  test('classic\'s keys off and 20,000 with no stored particles: a backup holding off and 20,000 changes nothing; one with the particles on writes the whole snapshot', async () => {
    const classic = { 'hw.particles': '0', 'hw.particlesCount': '20000' };
    {
      const w = world({ ...sealedLocal(LIST), ...classic }, [], [backupWith({ 'hw.tasks': j(LIST), 'mp.settings': j({ particles: { on: false, count: 20000, max: 20000 } }) })]);
      const a = boot(w);
      await a.load();
      const p = await preview(a, BID());
      assert.deepEqual(p.preview.groups.settings.changes, [], 'the preview lists nothing');
      const { r } = await run(a, BID(), { settings: true });
      assert.equal(r.status, 'noop', JSON.stringify(r));
      assert.equal(w.read('mp.settings'), null, 'no mp.settings was written');
    }
    {
      const w = world({ ...sealedLocal(LIST), ...classic }, [], [backupWith({ 'hw.tasks': j(LIST), 'mp.settings': j({ particles: { on: true } }) })]);
      const a = boot(w);
      await a.load();
      const { p, r } = await run(a, BID(), { settings: true });
      assert.deepEqual(p.preview.groups.settings.changes, [{ field: 'particles.on', value: true }]);
      assert.equal(r.status, 'written', JSON.stringify(r));
      assert.deepEqual(readJSON(w, 'mp.settings'), { particles: { on: true, count: 20000, max: 20000 } });
    }
  });

  test('a null default in the backup is restored as null', async () => {
    const w = world({ ...sealedLocal(LIST), 'mp.settings': j({ defaultColor: '#123456', defaultIconId: 'f_ceicon01' }) }, ['f_ceicon01'], [backupWith({ 'hw.tasks': j(LIST), 'mp.settings': j({ defaultColor: null, defaultIconId: null }) })]);
    const a = boot(w);
    await a.load();
    const { r } = await run(a, BID(), { tiles: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(readJSON(w, 'mp.settings'), { defaultColor: null, defaultIconId: null });
  });

  test('the "Never" row: hw.schema, mp.classic, mp.reminders, classic\'s keys, the markers and the build keys are not changed by a restore with every box on', async () => {
    const never = {
      'hw.schema': '2', 'mp.classic': '1', 'mp.reminders': '{"enabled":false}', 'hw.sort': 'title', 'hw.particles': '0', 'hw.particlesCount': '10', 'hw.particlesMax': '20',
      'hw.autosaveAttachments': '1', noFirstVisit: 'true', lastLoadedVersion: '{"major":1,"minor":1}', 'mp.welcomed': '1', 'mp.lastSeenVersion': '1.2', 'mp.lastRollOff': '{"build":"old"}',
      'mp.reminders.keys': 'local',
    };
    const backupNever = Object.fromEntries(Object.keys(never).map((k) => [k, k === 'hw.schema' ? '9' : `backup-${k}`]));
    const { w, a } = await setup(never, backupNever);
    const before = Object.fromEntries(Object.keys(never).map((k) => [k, w.read(k)]));
    const p = await preview(a, BID());
    const r = await apply(a, p.plan, { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    for (const k of Object.keys(never)) assert.equal(w.read(k), before[k], `${k} unchanged`);
    assert.equal(w.read('hw.schema'), '2', 'hw.schema is never written by a restore');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('missing files, refusals and the plan (items 19, 20)', () => {
  test('a backup item whose attachment record is gone: missingFiles names its index and id, and the reference is restored as it was', async () => {
    const t = item('t_m', { attachments: [{ id: 'f_gone0001', name: 'gone.txt', type: 'text/plain' }, { id: 'f_here0001', name: 'here.txt', type: 'text/plain' }] });
    const w = world(sealedLocal([item('t_a')]), ['f_here0001'], [backupWith({ 'hw.tasks': j([item('t_a'), t]) })]);
    const a = boot(w);
    await a.load();
    const { p, r } = await run(a, BID());
    assert.deepEqual(p.preview.tasks.missingFiles, [{ index: 1, id: 't_m', count: 1 }]);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(readJSON(w, 'hw.tasks')[1], t);
  });

  test('refusals and arguments: a file id is a TypeError, a missing backup is "missing", a blob that is not an mp-backup is "unreadable-backup", so is one whose hw.tasks does not parse', async () => {
    const junk = backupWith({});
    junk.id = `b_foreign_${BACKUP_AT}`;
    junk.kind = 'foreign';
    junk.blob = new Blob(['{"format":"other"}'], { type: 'application/json' });
    const bad = rawBackup('daily', BACKUP_AT, { keys: { 'hw.tasks': '{not a list' } });
    const w = world(sealedLocal([item('t_a')]), [], [junk, bad]);
    const a = boot(w);
    await a.load();
    await assert.rejects(() => a.io.previewRestore('f_abc'), (e) => e instanceof TypeError && /previewRestore/.test(e.message));
    assert.deepEqual(await preview(a, `b_prerestore_${BACKUP_AT + 5}`), { status: 'refused', reason: 'missing' });
    assert.deepEqual(await preview(a, junk.id), { status: 'refused', reason: 'unreadable-backup' });
    assert.deepEqual(await preview(a, bad.id), { status: 'refused', reason: 'unreadable-backup' });
  });

  test('applyRestore takes only a plan of this io\'s previewRestore and boolean boxes (TypeError naming applyRestore); a plan may be applied again', async () => {
    const w = world(sealedLocal([item('t_a', { title: 'now' })]), [], [backupWith({ 'hw.tasks': j([item('t_a', { title: 'then' })]) })]);
    const a = boot(w);
    await a.load();
    const p = await preview(a, BID());
    await assert.rejects(() => a.io.applyRestore({}), (e) => e instanceof TypeError && /applyRestore/.test(e.message));
    await assert.rejects(() => a.io.applyRestore(p.plan, { themes: 'yes' }), (e) => e instanceof TypeError && /applyRestore/.test(e.message));
    await assert.rejects(() => a.io.applyImport(p.plan, { mode: 'replace' }), (e) => e instanceof TypeError && /applyImport/.test(e.message));
    const r1 = await apply(a, p.plan);
    assert.equal(r1.status, 'written');
    const r2 = await apply(a, p.plan);
    assert.equal(r2.status, 'noop', 'applying it again finds nothing to change');
    assert.equal(keysOfKind(w, 'prerestore').length, 1 + 1, 'the seeded one and the first apply\'s; the noop took none');
  });

  test('phases and file storage: not-loaded, closed and an unavailable file store are refused at the preview', async () => {
    const w = world(sealedLocal([item('t_a')]), [], [backupWith({ 'hw.tasks': j([item('t_a')]) })]);
    const a = boot(w);
    assert.deepEqual(await preview(a, BID()), { status: 'refused', reason: 'not-loaded' });
    await a.load();
    await finish(a.store.close(), 6000);
    assert.deepEqual(await preview(a, BID()), { status: 'refused', reason: 'closed' });
    const w2 = world(sealedLocal([item('t_a')]), [], [backupWith({ 'hw.tasks': j([item('t_a')]) })]);
    w2.fake.onOpen = () => ({ kind: 'never' });
    const b = boot(w2);
    await b.load(6000);
    const r = await finish(b.io.previewRestore(BID()), 6000);
    assert.equal(r.status, 'refused');
    assert.equal(r.reason, 'files');
  });

  test('a restore that would change nothing writes nothing and takes no prerestore', async () => {
    const w = world(sealedLocal([item('t_a'), item('t_b')]), [], []);
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    const before = snapshot(w);
    const p = await preview(a, pre2);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.equal(p.preview.tasks.changedSince, 0);
    assert.equal(p.preview.tasks.comeBack, 0);
    const writesFrom = w.origin.log.length;
    const r = await apply(a, p.plan, { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'noop', JSON.stringify(r));
    assert.equal(keysOfKind(w, 'prerestore').length, 0);
    assert.deepEqual(w.origin.log.slice(writesFrom).filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY), []);
    assert.deepEqual(snapshot(w).records, before.records);
    assert.equal(w.read('hw.tasks'), before.keys['hw.tasks']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('the way out and the Undo (items 20 and 21)', () => {
  const corrupt = fixture('v1-classic-corrupt-tasks.json');

  test('restore over an unreadable hw.tasks writes the backup\'s list, the prerestore blob holds the unreadable string, the store becomes ready', async () => {
    const w = world({ ...asStored(corrupt.base), 'hw.tasks': corrupt.cases[0].raw }, [], [backupWith({ 'hw.tasks': j([item('t_back', { title: 'from the backup' })]) })]);
    const a = boot(w);
    await a.load();
    assert.equal(a.store.state().readOnly, 'unreadable');
    const p = await preview(a, BID());
    assert.equal(p.status, 'ok', JSON.stringify(p));
    assert.deepEqual(p.preview.local, { readable: false });
    const r = await apply(a, p.plan, {});
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(a.store.state().readOnly, null);
    assert.equal(a.store.state().phase, 'ready');
    assert.deepEqual(readJSON(w, 'hw.tasks').map((t) => t.id), ['t_back']);
    assert.equal((await w.blobKeys(r.backupId))['hw.tasks'], corrupt.cases[0].raw);
    assert.equal(w.read('hw.tasksSeal'), sealOf(w.read('hw.tasks')));
  });

  test('the Undo of a restore reverts every group written in one hold; a second undo is refused "done"', async () => {
    const LIST_NOW = [item('t_a', { title: 'now' }), item('t_n', { title: 'new since' })];
    const local = {
      ...sealedLocal(LIST_NOW), [THEMES_KEY]: j([theme('lo', 'local only')]), [ACTIVE_KEY]: 'lo', 'mp.tiles': j({ colors: ['#6d28d9'], icons: [] }), 'mp.settings': j({ view: 'list' }),
    };
    const w = world(local, ['f_ceicon01'], [backupWith({
      'hw.tasks': j([item('t_a', { title: 'then' })]), [THEMES_KEY]: j([theme('bk', 'backup')]), [ACTIVE_KEY]: 'bk', 'mp.tiles': j({ colors: ['#abcdef'], icons: ['f_ceicon01'] }), 'mp.settings': j({ view: 'calendar', defaultColor: '#10b981' }),
    })]);
    const a = boot(w);
    await a.load();
    const before = Object.fromEntries(['hw.tasks', THEMES_KEY, ACTIVE_KEY, 'mp.tiles', 'mp.settings'].map((k) => [k, w.read(k)]));
    const { r } = await run(a, BID(), { themes: true, tiles: true, settings: true });
    assert.equal(r.status, 'written', JSON.stringify(r));
    for (const g of ['themes', 'tiles', 'settings']) assert.equal(r.groups[g].status, 'written', g);
    assert.equal(w.read(ACTIVE_KEY), 'bk');
    assert.notEqual(w.read('hw.tasks'), before['hw.tasks']);
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.deepEqual(u.kept, []);
    for (const [k, v] of Object.entries(before)) assert.equal(w.read(k), v, `${k} as before the restore`);
    assert.deepEqual(await finish(a.io.undo(r.undo)), { status: 'refused', reason: 'done' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('another tab writes during the puts (item 20 step 6)', () => {
  test('a classic 1.1 commit while the second inline-move put is held: the restore is refused "changed", the prerestore is kept, no f_ record of the attempt is left, storage is the classic write', async () => {
    const w = world(asStored(LEG.local), []);
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    assert.equal((await finish(moveInlineFiles(a.store), 2000)).status, 'done');
    const p = await preview(a, pre2);
    const fBefore = fKeys(w);
    let n = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') && ++n === 2 ? { kind: 'late', afterMs: 3000 } : undefined);
    const pending = a.io.applyRestore(p.plan, {});
    await settle(200);
    await classicCommit(w, `(list) => { list.push({ id: 't_from_classic', title: 'by classic', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1 }); return list; }`);
    const classicRaw = w.read('hw.tasks');
    assert.ok(classicRaw.includes('t_from_classic'));
    const r = await finish(pending, 4000);
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'refused', JSON.stringify(r));
    assert.deepEqual({ reason: r.reason, stage: r.stage }, { reason: 'changed', stage: 'commit' });
    assert.equal(w.read('hw.tasks'), classicRaw);
    assert.equal(keysOfKind(w, 'prerestore').length, 1);
    assert.deepEqual(fKeys(w), fBefore);
  });

  // FX5-14 (review C5-5): `isHeld` cannot turn false inside the callback; `store.close()` is how a hold ends early (`tx.*` then answers
  // `closed`). Mutation: the restore's `dropPuts` made empty (the second moved file's record, put late, is left behind).
  test('FX5-14: the store is closed while an inline-move put is held: the restore ends failed at the commit (closed), nothing written, no f_ record left, the prerestore kept', async () => {
    const w = world(asStored(LEG.local), []);
    const a = boot(w);
    await a.load();
    const pre2 = keysOfKind(w, 'pre2')[0];
    assert.equal((await finish(moveInlineFiles(a.store), 2000)).status, 'done');
    const p = await preview(a, pre2);
    const fBefore = fKeys(w);
    const tasksBefore = w.read('hw.tasks');
    let n = 0;
    w.fake.onRequest = ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') && ++n === 2 ? { kind: 'late', afterMs: 3000 } : undefined);
    const pending = a.io.applyRestore(p.plan, {});
    await settle(200);
    const closing = a.store.close();
    const r = await finish(pending, 4000);
    await finish(closing, 4000);
    w.fake.onRequest = undefined;
    await settle(500);
    assert.equal(r.status, 'failed', JSON.stringify(r));
    assert.deepEqual({ stage: r.stage, cause: r.cause }, { stage: 'commit', cause: 'closed' });
    assert.equal(w.read('hw.tasks'), tasksBefore, 'hw.tasks is as it was');
    assert.deepEqual(fKeys(w), fBefore, 'no f_ record of the attempt is left');
    assert.equal(keysOfKind(w, 'prerestore').length, 1, 'the prerestore is kept');
    const have = new Set(w.records().map(([k]) => k));
    for (const t of readJSON(w, 'hw.tasks')) {
      for (const id of [t.iconId, ...(t.attachments ?? []).map((x) => x.id)]) if (typeof id === 'string' && id) assert.ok(have.has(id), `${id} is referenced and has its record`);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('a restore never rolls off its own target (fix loop 1, FX5-1: the prerestore it takes keeps the record it restores)', () => {
  // Three prerestore backups, the oldest one the target; the new prerestore would be the fourth, so its retention (the newest 3) would
  // roll the target off inside the same call unless `keep` names it.
  const FILE = 'f_oldest001';
  const setup = async () => {
    const targetKeys = { 'hw.tasks': j([item('t_a', { title: 'oldest state', iconId: FILE })]) };
    const B1 = rawBackup('prerestore', NOW - 3 * DAY, { keys: targetKeys, fileIds: [FILE] });
    const B2 = rawBackup('prerestore', NOW - 2 * DAY, { keys: { 'hw.tasks': j([item('t_a', { title: 'b2' })]) } });
    const B3 = rawBackup('prerestore', NOW - 1 * DAY, { keys: { 'hw.tasks': j([item('t_a', { title: 'b3' })]) } });
    const w = world(sealedLocal([item('t_a', { title: 'now' })]), [FILE], [B1, B2, B3]);
    const a = boot(w);
    await a.load();
    return { w, a, B1 };
  };
  const queuedIds = (w) => (w.read('mp.pendingDeletes') === null ? [] : readJSON(w, 'mp.pendingDeletes').map((e) => e.id));

  test('(a) the commit fails: the target still exists and none of its ids is queued', async () => {
    const { w, a, B1 } = await setup();
    assert.equal(keysOfKind(w, 'prerestore').length, 3);
    const p = await preview(a, B1.id);
    assert.equal(p.status, 'ok', JSON.stringify(p));
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const r = await apply(a, p.plan, {});
    assert.equal(r.status, 'failed', JSON.stringify(r));
    assert.equal(r.stage, 'commit');
    assert.ok(keysOfKind(w, 'prerestore').includes(B1.id), 'the backup the user restored is still there');
    assert.equal(queuedIds(w).includes(FILE), false, 'none of its ids is queued for deletion');
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'now');
  });

  test('(b) written, then Undo: the target still exists, before and after the Undo', async () => {
    const { w, a, B1 } = await setup();
    const { r } = await run(a, B1.id);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.ok(keysOfKind(w, 'prerestore').includes(B1.id), 'kept through the restore');
    assert.equal(queuedIds(w).includes(FILE), false);
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(readJSON(w, 'hw.tasks')[0].title, 'now');
    assert.ok(keysOfKind(w, 'prerestore').includes(B1.id), 'and after the Undo');
    // (the Undo releases the file the restored list used, so it is queued; the target's fileIds keep it protected, so it is never deleted)
    assert.ok(readJSON(w, 'mp.protectedFiles').includes(FILE), 'the target still protects its file');
    assert.ok(fKeys(w).includes(FILE), 'and the record exists');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
describe('what only a restore does: the active theme alone, a malformed local group, and the tracked kinds (fix loop 1, FX5-13)', () => {
  // Mutations (shown once in a scratch copy of io.js, never committed): `activeChanged` made `false` (the active-theme-only case is a
  // noop); the restore's malformed-key `return { status: 'refused', reason: 'malformed', key }` made `if (false) return 0;` (the group's own
  // refusal comes only after the tasks commit); `applyRestore` tracked as 'import', and the Undo tracked as 'import' instead of
  // `record.kind`.
  const LIST = [item('t_a', { title: 'same' })];
  const THEMES = j([theme('lo', 'local'), theme('bk', 'backup')]);

  test('a restore whose tasks and themes already match but whose backup active theme differs writes the active theme, after a prerestore', async () => {
    const w = world({ ...sealedLocal(LIST), [THEMES_KEY]: THEMES, [ACTIVE_KEY]: 'lo' }, [], [backupWith({ 'hw.tasks': j(LIST), [THEMES_KEY]: THEMES, [ACTIVE_KEY]: 'bk' })]);
    const a = boot(w);
    await a.load();
    const tasksBefore = w.read('hw.tasks');
    assert.equal(keysOfKind(w, 'prerestore').length, 1, 'the seeded backup is the only prerestore');
    const { p, r } = await run(a, BID(), { themes: true });
    assert.equal(p.preview.groups.themes.activeTheme, true);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.equal(r.groups.themes.activeTheme, 'written');
    assert.equal(w.read(ACTIVE_KEY), 'bk');
    assert.equal(w.read('hw.tasks'), tasksBefore, 'the tasks are as they were');
    assert.equal(w.read(THEMES_KEY), THEMES);
    assert.equal(keysOfKind(w, 'prerestore').length, 2, 'a prerestore was taken beside the seeded backup');
    const u = await finish(a.io.undo(r.undo));
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.equal(w.read(ACTIVE_KEY), 'lo');
  });

  test('a local mp.tiles of "[1" with the tiles box ticked: refused "malformed" naming the key, nothing written, no prerestore, the tasks not restored', async () => {
    const w = world({ ...sealedLocal(LIST), 'mp.tiles': '[1' }, [], [backupWith({ 'hw.tasks': j([item('t_a', { title: 'then' })]), 'mp.tiles': j({ colors: ['#abcdef'], icons: [] }) })]);
    const a = boot(w);
    await a.load();
    const p = await preview(a, BID());
    assert.equal(p.status, 'ok', JSON.stringify(p));
    const before = snapshot(w);
    assert.equal(keysOfKind(w, 'prerestore').length, 1, 'the seeded backup is the only prerestore');
    const r = await apply(a, p.plan, { tiles: true });
    assert.deepEqual({ status: r.status, reason: r.reason, key: r.key }, { status: 'refused', reason: 'malformed', key: 'mp.tiles' }, JSON.stringify(r));
    assert.deepEqual(snapshot(w), before, 'nothing written');
    assert.equal(w.read('mp.tiles'), '[1');
    assert.equal(keysOfKind(w, 'prerestore').length, 1, 'no prerestore was taken');
  });

  // (fix loop 2, FX5-18) The call is counted once, in its own kind: io's `store.track(..., kind)` counts it and the run's pipeline doesn't
  // (`counted: false`). Fix loop 1 pinned "above 0" because both counted it. The counts are read when the call starts and again after the
  // microtasks that reach the lock. Mutation: `counted: false` removed from io's three `run` calls.
  const turns = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
  const only = (kind) => ({ total: 1, save: 0, import: 0, restore: 0, export: 0, background: 0, [kind]: 1 });
  const none = { total: 0, save: 0, import: 0, restore: 0, export: 0, background: 0 };
  test('store.pending() counts a restore, an import and each Undo once, in its own kind', async () => {
    const w = world(sealedLocal([item('t_a', { title: 'now' })]), [], [backupWith({ 'hw.tasks': j([item('t_a', { title: 'then' })]) })]);
    const a = boot(w);
    await a.load();
    const counts = () => ({ ...a.store.pending() });
    const p = await preview(a, BID());
    assert.deepEqual(counts(), none);
    const pending = a.io.applyRestore(p.plan, {});
    assert.deepEqual(counts(), only('restore'), 'a restore, as it starts');
    await turns();
    assert.deepEqual(counts(), only('restore'), 'a restore, at the lock');
    const r = await finish(pending, 400);
    assert.equal(r.status, 'written', JSON.stringify(r));
    assert.deepEqual(counts(), none);
    const undoing = a.io.undo(r.undo);
    assert.deepEqual(counts(), only('restore'), 'a restore\'s Undo, as it starts');
    await turns(2); // an Undo is short: two turns are still inside its call
    assert.deepEqual(counts(), only('restore'), 'a restore\'s Undo, in its call');
    const u = await finish(undoing);
    assert.equal(u.status, 'written', JSON.stringify(u));
    assert.deepEqual(counts(), none);
    // an import, and its Undo, are imports
    const text = JSON.stringify({ version: 1, exportedAt: '2026-12-01T00:00:00.000Z', tasks: [item('t_imp', { title: 'imported' })] });
    const ip = await finish(a.io.previewImport(text));
    const importing = a.io.applyImport(ip.plan, { mode: 'merge' });
    assert.deepEqual(counts(), only('import'), 'an import, as it starts');
    await turns();
    assert.deepEqual(counts(), only('import'), 'an import, at the lock');
    const ir = await finish(importing, 400);
    assert.equal(ir.status, 'written', JSON.stringify(ir));
    assert.deepEqual(counts(), none);
    const iu = a.io.undo(ir.undo);
    assert.deepEqual(counts(), only('import'), 'an import\'s Undo, as it starts');
    await turns(2);
    assert.deepEqual(counts(), only('import'), 'an import\'s Undo, in its call');
    await finish(iu);
    assert.deepEqual(counts(), none);
  });
});
