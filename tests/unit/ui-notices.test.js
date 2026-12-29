// Unit tests of src/ui/notices.js (v1.3.8, item 14): the notices area over a fake store, io, exporter, dialogs, toast and save (the seams of v1.3.7's L5) and the
// small fake document of tests/helpers/fake-ui-dom.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): rows redrawn on every state event; a row kept
// after its notice is gone; the area not hidden when empty; Export raw data saving without a null check; a group reset without the question; the Restore of a
// foreign notice with the themes, tiles and settings boxes on; a first-load Delete without the question; two clicks of one action both run; the classic link's
// href taken from a variable; `foreign-unsaved` drawn.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { KEYS } from '../../src/core/schema.js';
import { createNotices } from '../../src/ui/notices.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

const WHEN = new Date(2026, 11, 20, 14, 3).getTime();
const OK = { [KEYS.themes]: 'ok', [KEYS.settings]: 'ok', [KEYS.tiles]: 'ok' };
const readOnlyUnreadable = { id: 'read-only', kind: 'read-only', why: 'unreadable', rawExport: true };
const firstLoad = (backups, over = {}) => ({
  id: 'read-only', kind: 'read-only', why: 'first-load', rawExport: false, notice: { kind: 'pre2', cause: 'full', complete: true, backups, ...over },
});

/** The world: every collaborator with a log, a state the test changes, and the area built over a static `#notices`. */
function world(over = {}) {
  const dom = createFakeUiDom();
  const root = dom.doc.createElement('section');
  root.id = 'notices';
  dom.doc.body.append(root);
  const log = { runs: 0, opens: [], reloads: 0, toasts: [], saves: [], confirms: [], dismissed: [], resets: [], deletes: [], previews: [], applies: [], undos: [], subs: 0, unsubs: 0 };
  const st = { phase: 'ready', readOnly: null, groups: { ...OK }, pendingForeign: null, notices: [], ...(over.state ?? {}) };
  const w = { listeners: new Map(), raw: { name: 'master-procrastinator-raw-2026-12-20.json', text: '{"rawExport":1}' }, confirm: true };
  const store = {
    state: () => st,
    on(name, fn) { log.subs += 1; w.listeners.set(name, fn); return () => { log.unsubs += 1; w.listeners.delete(name); }; },
    dismissNotice(id) { log.dismissed.push(id); st.notices = st.notices.filter((n) => n.id !== id); w.listeners.get('state')?.(st); },
    rawExport() { return w.raw; },
    resetGroup(key) { log.resets.push(key); return Promise.resolve(w.reset ?? { status: 'written' }); },
    deleteBackup(id) { log.deletes.push(id); return w.deleteGate !== undefined ? w.deleteGate.promise : Promise.resolve(w.deleteResult ?? { status: 'deleted' }); },
  };
  const io = {
    previewRestore(id) { log.previews.push(id); return Promise.resolve(w.preview ?? { status: 'ok', plan: { p: 1 }, preview: { backup: { id, kind: 'foreign', createdAt: WHEN, app: '1.3.7' } } }); },
    applyRestore(plan, boxes) { log.applies.push({ plan, boxes }); return Promise.resolve(w.apply ?? { status: 'written', undo: { u: 1 } }); },
    undo(record) { log.undos.push(record); return Promise.resolve(w.undo ?? { status: 'written', kept: [] }); },
  };
  const exporter = { run() { log.runs += 1; return w.runGate !== undefined ? w.runGate.promise : Promise.resolve(); } };
  const dialogs = {
    openDialog() { return { close() {} }; },
    confirmDialog(doc, opts) { log.confirms.push(opts); return Promise.resolve(w.confirm); },
  };
  const toast = (doc, opts) => { log.toasts.push(opts); return { close() {} }; };
  const save = (doc, text, name) => { log.saves.push({ text, name }); };
  const build = () => createNotices(dom.doc, {
    store, io, exporter, openData: (s) => log.opens.push(s), reload: () => { log.reloads += 1; }, dialogs, toast, save, ...(over.options ?? {}),
  });
  /** Set the state's notices and tell the subscriber. */
  const put = (notices, groups) => {
    st.notices = notices;
    if (groups !== undefined) st.groups = { ...OK, ...groups };
    w.listeners.get('state')?.(st);
  };
  return { dom, root, log, st, w, store, io, build, put };
}

const rowsOf = (root) => root.byClass('notice');
const btn = (row, text) => row.byTag('button').find((b) => b.textContent === text) ?? null;
const labels = (row) => row.byTag('button').map((b) => b.textContent);
const live = (root) => root.children.find((c) => c.getAttribute('role') === 'status');

describe('the area', () => {
  // Changes on purpose in v2.0.0: the area is never `hidden` (data.css takes the box of an empty one, data-notices N11)
  test('a live region is made when the markup has none; the area is never hidden, so the region is there before the first notice', () => {
    const w = world();
    w.build();
    const region = live(w.root);
    assert.equal(region.getAttribute('aria-live'), 'polite');
    assert.equal(w.root.hidden, false);
    w.put([{ id: 'files', kind: 'files', cause: 'unavailable' }]);
    assert.equal(w.root.hidden, false);
    assert.equal(rowsOf(w.root).length, 1);
    w.put([]);
    assert.equal(w.root.hidden, false);
    assert.equal(rowsOf(w.root).length, 0);
  });

  test('a static live region of the markup is used, not duplicated', () => {
    const w = world();
    const region = w.dom.doc.createElement('div');
    region.setAttribute('role', 'status');
    w.root.append(region);
    w.build();
    assert.equal(w.root.children.length, 1);
    w.put([{ id: 'files', kind: 'files', cause: 'unavailable' }]);
    assert.equal(region.children.length, 1);
  });

  test('the notices already in the state are drawn at once; foreign-unsaved is not drawn', () => {
    const w = world({ state: { notices: [{ id: 'foreign-unsaved', kind: 'foreign-unsaved', source: 'memory', cause: 'full' }, { id: 'files', kind: 'files', cause: 'unavailable' }] } });
    w.build();
    assert.deepEqual(rowsOf(w.root).map((r) => r.getAttribute('data-notice')), ['files']);
  });

  test('a row is kept while its words are the same, redrawn when they change, and removed with its notice', () => {
    const w = world();
    w.build();
    w.put([{ id: 'inline', kind: 'inline', count: 2, causes: ['full'], moving: false }, { id: 'files', kind: 'files', cause: 'unavailable' }]);
    const [inline, files] = rowsOf(w.root);
    w.put([{ id: 'inline', kind: 'inline', count: 2, causes: ['full'], moving: false }, { id: 'files', kind: 'files', cause: 'unavailable' }]);
    assert.equal(rowsOf(w.root)[0], inline, 'the same words: the same element');
    assert.equal(rowsOf(w.root)[1], files);
    w.put([{ id: 'inline', kind: 'inline', count: 3, causes: ['full'], moving: false }, { id: 'files', kind: 'files', cause: 'unavailable' }]);
    const after = rowsOf(w.root);
    assert.notEqual(after[0], inline, 'new words: a new element');
    assert.match(after[0].text(), /3 tasks hold files/);
    assert.equal(after[1], files, 'the other row is untouched');
    assert.deepEqual(after.map((r) => r.getAttribute('data-notice')), ['inline', 'files'], 'the order is kept');
    w.put([{ id: 'files', kind: 'files', cause: 'unavailable' }]);
    assert.deepEqual(rowsOf(w.root).map((r) => r.getAttribute('data-notice')), ['files']);
    assert.equal(rowsOf(w.root)[0], files);
  });

  test('dispose ends the subscription', () => {
    const w = world();
    const notices = w.build();
    assert.equal(w.log.subs, 1);
    notices.dispose();
    assert.equal(w.log.unsubs, 1);
    notices.dispose();
    assert.equal(w.log.unsubs, 1);
  });

  test('wrong arguments are TypeErrors that name the function and the field', () => {
    const w = world();
    for (const [options, re] of [
      [{ store: {} }, /store must be a store/], [{ io: null }, /io must be an io/], [{ exporter: {} }, /exporter must be an exporter/],
      [{ openData: 1 }, /openData must be a function/], [{ reload: null }, /reload must be a function/], [{ toast: 1 }, /toast must be a function/],
      [{ save: 1 }, /save must be a function/], [{ dialogs: {} }, /dialogs must have/],
    ]) assert.throws(() => w.build.call(null) && createNotices(w.dom.doc, { ...base(w), ...options }), re);
    assert.throws(() => createNotices(null, base(w)), /createNotices: doc must be a document/);
    assert.throws(() => createNotices(w.dom.doc, null), /createNotices: options must be an object/);
    const bare = createFakeUiDom();
    assert.throws(() => createNotices(bare.doc, base(w)), /createNotices: the page has no #notices/);
  });
});

function base(w) {
  return { store: w.store, io: w.io, exporter: { run() {} }, openData() {}, reload() {}, dialogs: { openDialog() {}, confirmDialog() {} }, toast() {}, save() {} };
}

describe('the kinds and their buttons', () => {
  const draw = (notices, groups) => {
    const w = world();
    w.build();
    w.put(notices, groups);
    return { w, rows: rowsOf(w.root) };
  };

  test('read-only unreadable: the sentence and Export raw data, Restore a backup, Import and replace', () => {
    const { rows } = draw([readOnlyUnreadable]);
    assert.equal(rows[0].byClass('notice-text')[0].text(), "Your saved tasks can't be read, so nothing was changed. The list is read-only.");
    assert.deepEqual(labels(rows[0]), ['Export raw data', 'Restore a backup', 'Import and replace']);
    assert.equal(rows[0].className, 'notice');
  });

  test('read-only schema-newer: Reload only', () => {
    const { rows } = draw([{ id: 'read-only', kind: 'read-only', why: 'schema-newer', rawExport: false }]);
    assert.match(rows[0].text(), /A newer version of the app saved your tasks/);
    assert.deepEqual(labels(rows[0]), ['Reload']);
  });

  test('first-load: the cause in the sentence (none without one), Export, the classic link, the backups as rows with Delete', () => {
    const backups = [{ id: 'b_pre2_1', kind: 'pre2', createdAt: WHEN }, { id: 'b_daily_2', kind: 'daily', createdAt: WHEN }];
    const { rows } = draw([firstLoad(backups)]);
    const [row] = rows;
    assert.match(row.byClass('notice-text')[0].text(), /^Couldn't save the safety backup the new version makes before its first change \(storage is full\), so nothing can be changed\.$/);
    assert.equal(row.byClass('notice-backup').length, 2);
    assert.match(row.byClass('notice-backup-label')[0].text(), /^Before the new version, /);
    assert.deepEqual(labels(row), ['Delete', 'Delete', 'Export']);
    const link = row.byTag('a')[0];
    assert.equal(link.href, 'v1/');
    assert.equal(link.textContent, 'Open the classic version');
    assert.equal(link.className, 'ghost-btn small');
    const none = draw([firstLoad([], { cause: null })]).rows[0];
    assert.doesNotMatch(none.byClass('notice-text')[0].text(), /\(/);
    assert.equal(none.byClass('notice-backup').length, 0);
  });

  test('first-load with an unlisted backup set says so', () => {
    const { rows } = draw([firstLoad([], { complete: false, cause: 'unavailable' })]);
    assert.match(rows[0].text(), /Your backups can't be listed right now\./);
  });

  test('inline moving has no buttons; inline stuck has Export, Manage backups and Storage', () => {
    const moving = draw([{ id: 'inline', kind: 'inline', count: 2, causes: [], moving: true }]).rows[0];
    assert.match(moving.text(), /^Moving the files of 2 tasks into storage…/);
    assert.deepEqual(labels(moving), []);
    const stuck = draw([{ id: 'inline', kind: 'inline', count: 1, causes: ['full'], moving: false }]).rows[0];
    assert.deepEqual(labels(stuck), ['Export', 'Manage backups', 'Storage']);
  });

  test('files: the sentence and Dismiss', () => {
    const row = draw([{ id: 'files', kind: 'files', cause: 'unavailable' }]).rows[0];
    assert.match(row.text(), /^File storage isn't available/);
    assert.deepEqual(labels(row), ['Dismiss']);
  });

  test('write-failed: the danger style, Export now, Manage backups only for a full store, Dismiss', () => {
    const full = draw([{ id: 'write-failed', kind: 'write-failed', cause: 'full', key: 'hw.tasks' }]).rows[0];
    assert.equal(full.className, 'notice danger');
    assert.deepEqual(labels(full), ['Export now', 'Manage backups', 'Dismiss']);
    const other = draw([{ id: 'write-failed', kind: 'write-failed', cause: 'unavailable', key: 'hw.tasks' }]).rows[0];
    assert.deepEqual(labels(other), ['Export now', 'Dismiss']);
    assert.equal(other.className, 'notice danger');
  });

  test('backup-failed: Export, Manage backups, Dismiss', () => {
    const row = draw([{ id: 'backup-failed:shadow', kind: 'shadow', cause: 'full' }]).rows[0]; // the store's shape: the backup's kind overwrites `kind` (FX8-12)
    assert.deepEqual(labels(row), ['Export', 'Manage backups', 'Dismiss']);
    assert.equal(row.className, 'notice');
  });

  test('foreign: one-click restore has Restore and Dismiss; marker and shadow kinds follow the null fields', () => {
    const one = draw([{ id: 'foreign:b_1', kind: 'foreign', source: 'memory', oneClickRestore: true, backupId: 'b_foreign_1', changedSince: 3 }]).rows[0];
    assert.match(one.text(), /^An older tab replaced your tasks\. The list shown before is saved as a backup\. 3 tasks changed since\./);
    assert.deepEqual(labels(one), ['Restore', 'Dismiss']);
    const marker = draw([{ id: 'marker', kind: 'marker', markerAt: WHEN, shadowAt: WHEN, backupId: 'b_shadow_1' }]).rows[0];
    assert.match(marker.text(), /Your tasks were changed by an older tab on .+ A copy from .+ is in Settings › Data\./);
    assert.deepEqual(labels(marker), ['Manage backups', 'Dismiss']);
    const noDate = draw([{ id: 'marker', kind: 'marker', markerAt: null, shadowAt: WHEN, backupId: 'b_shadow_1' }]).rows[0];
    assert.match(noDate.text(), /^Your tasks were changed by an older tab\. A copy from/);
    const none = draw([{ id: 'foreign:none', kind: 'foreign', source: 'shadow', oneClickRestore: false, backupId: null, shadowAt: null, changedSince: null }]).rows[0];
    assert.match(none.text(), /There was no earlier copy to keep\./);
    assert.deepEqual(labels(none), ['Dismiss']);
    assert.doesNotMatch(none.text(), /Settings › Data/);
  });

  test('lock-wait has no buttons', () => {
    const row = draw([{ id: 'lock-wait', kind: 'lock-wait', since: 1 }]).rows[0];
    assert.equal(row.text(), 'Waiting for another tab of the app to finish…');
    assert.deepEqual(labels(row), []);
  });

  test('a malformed group is drawn from the load on, in group order, with Export raw data and the reset', () => {
    const w = world({ state: { groups: { ...OK, [KEYS.tiles]: 'malformed', [KEYS.themes]: 'malformed' } } });
    w.build();
    const rows = rowsOf(w.root);
    assert.deepEqual(rows.map((r) => r.getAttribute('data-notice')), [`group:${KEYS.themes}`, `group:${KEYS.tiles}`]);
    assert.match(rows[0].text(), /^Your saved themes can't be read, so changes to them aren't saved\./);
    assert.deepEqual(labels(rows[0]), ['Export raw data', 'Reset this group to defaults']);
    assert.doesNotMatch(rows[0].text(), /hw\./, 'no key is shown');
    w.put([], { [KEYS.tiles]: 'malformed' });
    assert.deepEqual(rowsOf(w.root).map((r) => r.getAttribute('data-notice')), [`group:${KEYS.tiles}`]);
  });

  test('an unknown kind is not drawn', () => {
    const { rows } = draw([{ id: 'x', kind: 'something-new' }]);
    assert.equal(rows.length, 0);
  });
});

describe('the buttons act', () => {
  const setup = (notice, groups) => {
    const w = world();
    w.build();
    w.put(Array.isArray(notice) ? notice : [notice], groups);
    return { w, row: rowsOf(w.root)[0] };
  };

  test('Export and Export now run the page\'s exporter', async () => {
    const a = setup({ id: 'inline', kind: 'inline', count: 1, causes: [], moving: false });
    btn(a.row, 'Export').click();
    const b = setup({ id: 'write-failed', kind: 'write-failed', cause: 'unavailable', key: 'k' });
    btn(b.row, 'Export now').click();
    await settle();
    assert.equal(a.w.log.runs, 1);
    assert.equal(b.w.log.runs, 1);
  });

  test('Manage backups, Storage, Restore a backup and Import and replace open their sections; Reload reloads', async () => {
    const a = setup({ id: 'inline', kind: 'inline', count: 1, causes: ['full'], moving: false });
    btn(a.row, 'Manage backups').click();
    await settle();
    btn(a.row, 'Storage').click();
    await settle();
    const b = setup(readOnlyUnreadable);
    btn(b.row, 'Restore a backup').click();
    await settle();
    btn(b.row, 'Import and replace').click();
    await settle();
    assert.deepEqual(a.w.log.opens, ['backups', 'storage']);
    assert.deepEqual(b.w.log.opens, ['backups', 'import']);
    const c = setup({ id: 'read-only', kind: 'read-only', why: 'schema-newer' });
    btn(c.row, 'Reload').click();
    assert.equal(c.w.log.reloads, 1);
  });

  test('Dismiss calls store.dismissNotice with the notice id and the row goes', () => {
    const { w, row } = setup({ id: 'files', kind: 'files', cause: 'unavailable' });
    btn(row, 'Dismiss').click();
    assert.deepEqual(w.log.dismissed, ['files']);
    assert.equal(rowsOf(w.root).length, 0);
    assert.equal(w.root.hidden, false);
  });

  test('Export raw data saves the store\'s raw export; nothing to export is a toast and no file', async () => {
    const { w, row } = setup(readOnlyUnreadable);
    btn(row, 'Export raw data').click();
    await settle();
    assert.deepEqual(w.log.saves, [{ text: '{"rawExport":1}', name: 'master-procrastinator-raw-2026-12-20.json' }]);
    w.w.raw = null;
    btn(rowsOf(w.root)[0], 'Export raw data').click();
    await settle();
    assert.equal(w.log.saves.length, 1);
    assert.equal(w.log.toasts.at(-1).text, 'Nothing to export: every saved key can be read now.');
  });

  test('Reset this group asks first; Cancel writes nothing; Reset calls resetGroup and says so', async () => {
    const w = world();
    w.build();
    w.put([], { [KEYS.settings]: 'malformed' });
    w.w.confirm = false;
    btn(rowsOf(w.root)[0], 'Reset this group to defaults').click();
    await settle();
    assert.equal(w.log.confirms.length, 1);
    assert.equal(w.log.confirms[0].danger, true);
    assert.match(w.log.confirms[0].title, /^Reset settings to the defaults\?$/);
    assert.deepEqual(w.log.resets, []);
    w.w.confirm = true;
    btn(rowsOf(w.root)[0], 'Reset this group to defaults').click();
    await settle();
    assert.deepEqual(w.log.resets, [KEYS.settings]);
    assert.equal(w.log.toasts.at(-1).text, 'Settings reset to defaults.');
  });

  test('a reset that could not save its backup says so and nothing else', async () => {
    const w = world();
    w.build();
    w.put([], { [KEYS.tiles]: 'malformed' });
    w.w.reset = { status: 'failed', stage: 'backup', cause: 'full' };
    btn(rowsOf(w.root)[0], 'Reset this group to defaults').click();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, "Couldn't save the safety backup first, so nothing was reset.");
    assert.equal(w.log.toasts.at(-1).kind, 'error');
  });

  test('the one-click Restore: the tasks of the backup only, then Dismiss and an Undo toast whose action runs io.undo', async () => {
    const { w, row } = setup({ id: 'foreign:b_foreign_1', kind: 'foreign', source: 'memory', oneClickRestore: true, backupId: 'b_foreign_1', changedSince: null });
    btn(row, 'Restore').click();
    await settle();
    assert.deepEqual(w.log.previews, ['b_foreign_1']);
    assert.deepEqual(w.log.applies, [{ plan: { p: 1 }, boxes: { themes: false, tiles: false, settings: false } }]);
    assert.deepEqual(w.log.dismissed, ['foreign:b_foreign_1']);
    const t = w.log.toasts.at(-1);
    assert.equal(t.text, 'Put back the tasks from before. Undo discards changes made since.');
    assert.equal(t.action.label, 'Undo');
    assert.equal(t.action.undo, true);
    t.action.run();
    await settle();
    assert.deepEqual(w.log.undos, [{ u: 1 }]);
    assert.equal(w.log.toasts.at(-1).text, 'Undone.');
  });

  test('the one-click Restore: a refused preview, a refused apply and a noop each say their sentence and keep the notice (a noop dismisses it)', async () => {
    const a = setup({ id: 'foreign:b', kind: 'foreign', source: 'memory', oneClickRestore: true, backupId: 'b_foreign_1' });
    a.w.w.preview = { status: 'refused', reason: 'unreadable-backup' };
    btn(a.row, 'Restore').click();
    await settle();
    assert.equal(a.w.log.applies.length, 0);
    assert.equal(a.w.log.toasts.at(-1).kind, 'error');
    assert.match(a.w.log.toasts.at(-1).text, /backup/i);
    assert.deepEqual(a.w.log.dismissed, []);
    const b = setup({ id: 'foreign:b', kind: 'foreign', source: 'memory', oneClickRestore: true, backupId: 'b_foreign_1' });
    b.w.w.apply = { status: 'refused', reason: 'changed', backupId: 'b_prerestore_1' };
    btn(b.row, 'Restore').click();
    await settle();
    assert.equal(b.w.log.toasts.at(-1).kind, 'error');
    assert.deepEqual(b.w.log.dismissed, []);
    // a write between the preview and the apply: a sentence that fits a notice with no numbers on it (FX8-4)
    for (const refusal of [{ status: 'refused', reason: 'changed', backupId: 'b_prerestore_1' }, { status: 'refused', reason: 'stale-plan' }]) {
      const r = setup({ id: 'foreign:b', kind: 'foreign', source: 'memory', oneClickRestore: true, backupId: 'b_foreign_1' });
      r.w.w.apply = refusal;
      btn(r.row, 'Restore').click();
      await settle();
      assert.equal(r.w.log.toasts.at(-1).text, 'Your tasks changed meanwhile, so nothing was put back. Try Restore again.');
      assert.equal(r.w.log.toasts.at(-1).kind, 'error');
      assert.doesNotMatch(r.w.log.toasts.at(-1).text, /numbers/);
      assert.deepEqual(r.w.log.dismissed, []);
    }
    const c = setup({ id: 'foreign:b', kind: 'foreign', source: 'memory', oneClickRestore: true, backupId: 'b_foreign_1' });
    c.w.w.apply = { status: 'noop' };
    btn(c.row, 'Restore').click();
    await settle();
    assert.equal(c.w.log.toasts.at(-1).text, 'Nothing was put back: the list stored now is the one from before.');
    assert.deepEqual(c.w.log.dismissed, ['foreign:b']);
  });

  test('a first-load backup\'s Delete asks first (the pre2 sentence for pre2), deletes, drops the row and offers Reload to try again', async () => {
    const backups = [{ id: 'b_pre2_1', kind: 'pre2', createdAt: WHEN }, { id: 'b_daily_2', kind: 'daily', createdAt: WHEN }];
    const { w, row } = setup(firstLoad(backups));
    w.w.confirm = false;
    row.byTag('button')[0].click();
    await settle();
    assert.equal(w.log.confirms.length, 1);
    assert.equal(w.log.confirms[0].title, 'Delete this backup?');
    assert.match(w.log.confirms[0].text, /never made again/);
    assert.deepEqual(w.log.deletes, [], 'Cancel deletes nothing');
    w.w.confirm = true;
    row.byTag('button')[0].click();
    await settle();
    assert.deepEqual(w.log.deletes, ['b_pre2_1']);
    const after = rowsOf(w.root)[0];
    assert.equal(after.byClass('notice-backup').length, 1);
    assert.match(after.text(), /Reload to try again\./);
    assert.equal(w.log.toasts.at(-1).text, 'Backup deleted.');
    btn(after, 'Reload').click();
    await settle();
    assert.equal(w.log.reloads, 1);
    // the second one has no pre2 sentence
    after.byTag('button')[0].click();
    await settle();
    assert.doesNotMatch(w.log.confirms.at(-1).text, /never made again/);
  });

  test('a refused deletion keeps the row and says why', async () => {
    const { w, row } = setup(firstLoad([{ id: 'b_daily_2', kind: 'daily', createdAt: WHEN }]));
    w.w.deleteResult = { status: 'refused', reason: 'read-only', why: 'schema-newer' };
    row.byTag('button')[0].click();
    await settle();
    assert.equal(rowsOf(w.root)[0].byClass('notice-backup').length, 1);
    assert.equal(w.log.toasts.at(-1).kind, 'error');
  });

  test('one action runs at a time: a second click while it runs is ignored, and the buttons say they are busy', async () => {
    const { w, row } = setup({ id: 'inline', kind: 'inline', count: 1, causes: ['full'], moving: false });
    w.w.runGate = deferred();
    btn(row, 'Export').click();
    btn(row, 'Export').click();
    btn(row, 'Manage backups').click();
    assert.equal(w.log.runs, 1);
    assert.deepEqual(w.log.opens, []);
    assert.equal(btn(row, 'Manage backups').getAttribute('aria-disabled'), 'true');
    w.w.runGate.resolve();
    await settle();
    assert.equal(btn(row, 'Manage backups').getAttribute('aria-disabled'), null);
    btn(row, 'Manage backups').click();
    assert.deepEqual(w.log.opens, ['backups']);
  });

  test('a TypeError out of an action is thrown again from a timer and the buttons come back', async () => {
    const w = world({ options: { openData: () => { throw new TypeError('boom'); } } });
    w.build();
    w.put([{ id: 'inline', kind: 'inline', count: 1, causes: ['full'], moving: false }]);
    const row = rowsOf(w.root)[0];
    const seen = [];
    const original = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => original(() => { try { fn(...rest); } catch (e) { seen.push(e.message); } }, ms);
    try {
      btn(row, 'Manage backups').click();
      await new Promise((resolve) => original(resolve, 10));
    } finally {
      globalThis.setTimeout = original;
    }
    assert.deepEqual(seen, ['boom']);
    assert.equal(btn(row, 'Manage backups').getAttribute('aria-disabled'), null);
  });
});
