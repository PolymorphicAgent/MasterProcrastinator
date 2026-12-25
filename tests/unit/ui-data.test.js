// Unit tests of src/ui/settings/data.js (v1.3.8, items 13, 15, 17, 18 and 19's row): the Data tab over a fake store, io, exporter, storage readout, preview copy,
// dialogs, toast and save, and the small fake document of tests/helpers/fake-ui-dom.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): persist() called on open; the switch written
// without a change; Clear completed's targets taken from every `clearable` view; the counts fired in parallel; the counts not stopped by dispose; Delete
// enabled in first-load; Restore enabled in schema-newer; a stored file name shown in the copy row; the copy deleted without the question.
// v1.4.0 (item 16): Clear past & dismissed events' targets taken from every event view (and not from `isPastEvent`); the held or the repeated views not left out;
// the clearCompleted store call used for the events button; the row not repainted on `change`.
// v1.7.3 (Stored files): the section built in preview mode; its rows shown before an answer; both buttons at once; a stop not written in the row; the date
// gate reading storage at a clock wake; a late answer drawn over a newer one; `disposed` not checked after the question; `working` not set; no focus move.

import assert from 'node:assert/strict';
import { afterEach, describe, mock, test } from 'node:test';
import { CLEANUP_STOPS } from '../../src/core/cleanup.js';
import { KEYS } from '../../src/core/schema.js';
import { cleanupStopText } from '../../src/ui/data-model.js';
import { buildData } from '../../src/ui/settings/data.js';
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
const rec = (over = {}) => ({ id: 'b_daily_1', kind: 'daily', createdAt: WHEN, app: '1.3.7', build: 'x', size: 2048, name: 'n', fileIds: [], ...over });
const view = (over = {}) => ({ id: 't_1', index: 0, title: 'T', completed: true, clearable: true, clearHeld: false, holdsInline: false, ...over });

/** The world: every collaborator with a log, a state the test changes, and the built panel. */
function world(over = {}) {
  const dom = createFakeUiDom();
  const log = { mutations: [], clears: [], eventClears: [], reinserts: [], deletes: [], toasts: [], saves: [], confirms: [], dialogs: [], summaries: [], exports: [], runs: 0, persists: 0, subs: 0, unsubs: 0, infos: 0, finds: 0, presses: [] };
  const st = { phase: 'ready', readOnly: null, files: 'available', groups: { [KEYS.settings]: 'ok', [KEYS.themes]: 'ok', [KEYS.tiles]: 'ok' }, pendingForeign: null, notices: [] };
  const w = { st, views: [], raw: '[]', settingsRaw: null, settingsState: 'ok', backups: { complete: true, backups: [], unreadable: [] }, listeners: new Map(), info: { waiting: { count: 0, bytes: 0, after: null }, found: null, reason: null } };
  const store = {
    state: () => st,
    tasks: () => ({ raw: w.raw, views: w.views }),
    group: (key) => ({ raw: key === KEYS.settings ? w.settingsRaw : null, state: key === KEYS.settings ? w.settingsState : 'absent' }),
    // a set of listeners per name, as the bus has: the Stored files section takes a second `change` listener
    on(name, fn) {
      log.subs += 1;
      if (!w.listeners.has(name)) w.listeners.set(name, new Set());
      w.listeners.get(name).add(fn);
      return () => { log.unsubs += 1; w.listeners.get(name).delete(fn); };
    },
    async cleanupInfo() { log.infos += 1; return gate.info === null ? structuredClone(w.info) : gate.info(); },
    async findUnusedFiles() { log.finds += 1; return gate.find === null ? w.findResult ?? { status: 'noop', count: 0 } : gate.find(); },
    async deleteUnusedFiles(scannedAt) { log.presses.push(scannedAt); return gate.press === null ? w.pressResult ?? { status: 'noop', kept: 0, gone: 0 } : gate.press(); },
    async mutateKey(key, apply, opts) {
      const value = w.settingsRaw === null ? {} : JSON.parse(w.settingsRaw);
      const out = apply(value, {});
      log.mutations.push({ key, out, opts });
      return w.mutateResult ?? { status: out === null ? 'noop' : 'written' };
    },
    async clearCompleted(opts) { log.clears.push(opts); return w.clearResult ?? { status: 'written', removed: [{ id: 't_1', json: '{}', before: [], after: [] }], skipped: [] }; },
    async clearPastEvents(opts) { log.eventClears.push(opts); return w.clearEventsResult ?? { status: 'written', removed: [{ id: 'e_1', json: '{}', before: [], after: [] }], skipped: [] }; },
    async reinsertItems(removed) { log.reinserts.push(removed); return { status: 'written', reinserted: removed.map((r) => r.id), skipped: [] }; },
    async listBackups() { return w.backups; },
    async deleteBackup(id) { log.deletes.push(id); return w.deleteResult ?? { status: 'deleted' }; },
  };
  const gate = { summaries: null, restore: undefined, info: null, find: null, press: null, confirm: null };
  const io = {
    async backupSummary(id) {
      log.summaries.push(id);
      if (gate.summaries !== null) return gate.summaries(id);
      return { status: 'ok', count: 12, tasks: 'ok' };
    },
    async exportBackup(id) { log.exports.push(id); return w.exportResult ?? { status: 'ok', name: 'todo-backup-daily-2026-12-20.json', blob: new Blob(['{}']), unreadable: [], skipped: [] }; },
    async previewRestore(id) { log.restoreOf = id; log.restores = (log.restores ?? 0) + 1; if (gate.restore !== undefined) await gate.restore; return { status: 'refused', reason: 'unreadable-backup' }; },
  };
  let running = false;
  const exporterFns = new Set();
  const exporter = {
    run() { log.runs += 1; return Promise.resolve(); },
    running: () => running,
    onChange(fn) { exporterFns.add(fn); return () => exporterFns.delete(fn); },
    setRunning(v) { running = v; for (const fn of [...exporterFns]) fn(v); },
    listeners: () => exporterFns.size,
  };
  const answers = { estimate: { status: 'ok', usage: 12_345_678, quota: 1_000_000_000 }, persisted: { status: 'ok', persisted: false }, persist: { status: 'ok', persisted: true }, ...(over.storage ?? {}) };
  const storage = {
    estimate: () => Promise.resolve(answers.estimate),
    persisted: () => Promise.resolve(answers.persisted),
    persist() { log.persists += 1; return typeof answers.persist === 'function' ? answers.persist() : Promise.resolve(answers.persist); },
  };
  w.copyStatus = { state: 'none' };
  const copy = over.copy === null ? null : {
    status: () => Promise.resolve(w.copyStatus),
    remove() { log.copyRemoves = (log.copyRemoves ?? 0) + 1; return Promise.resolve(w.copyRemove ?? { status: 'deleted' }); },
    exportCopy() { log.copyExports = (log.copyExports ?? 0) + 1; return Promise.resolve(w.copyExport ?? { status: 'ok', name: 'todo-preview-copy-2026-12-20.json', blob: new Blob(['{}']), unreadable: [], skipped: [] }); },
  };
  let confirmAnswer = true;
  const dialogs = {
    openDialog(doc, opts) { log.dialogs.push(opts); return { close() {} }; },
    confirmDialog(doc, opts) { log.confirms.push(opts); return gate.confirm === null ? Promise.resolve(confirmAnswer) : gate.confirm(); },
  };
  const toast = (doc, opts) => { log.toasts.push(opts); return { close() {} }; };
  const save = (doc, blob, name) => { log.saves.push(name); };
  Object.assign(w, over.world ?? {});
  const clockFns = new Set();
  const onClock = (fn) => { clockFns.add(fn); return () => clockFns.delete(fn); };
  const build = () => buildData(dom.doc, { store, io, exporter, storage, copy: copy === undefined ? null : copy, mode: over.mode ?? 'preview', dialogs, toast, save, onClock });
  return {
    dom, log, w, st, store, io, exporter, storage, copy, gate, dialogs, build, setConfirm: (v) => { confirmAnswer = v; },
    emit: (name) => { for (const fn of [...(w.listeners.get(name) ?? [])]) fn({}); },
    clockFns, tickClock: () => { for (const fn of [...clockFns]) fn(); },
  };
}

const rowsOf = (data) => data.element.byClass('kv');
const btn = (data, text) => data.element.byTag('button').find((b) => b.textContent === text) ?? data.element.byTag('button').find((b) => b.textContent.startsWith(text));
const titles = (data) => data.element.byTag('h3').map((h) => h.id);
const off = (el) => el.getAttribute('aria-disabled') === 'true';

describe('the structure', () => {
  test('preview mode: the sections in order, each heading an h3.sec-title with tabindex -1 and its id; no preview-copy section', async () => {
    const w = world();
    const data = w.build();
    await settle();
    assert.deepEqual(titles(data), ['data-storage', 'data-export', 'data-import', 'data-completed', 'data-backups']);
    for (const h of data.element.byTag('h3')) {
      assert.equal(h.className, 'sec-title');
      assert.equal(h.tabIndex, -1);
    }
    assert.deepEqual(data.element.byTag('h3').map((h) => h.textContent), ['Storage', 'Export', 'Import', 'Completed tasks', 'Backups']);
    assert.equal(data.element.className, 'data-panel');
  });

  test('real mode with a copy: the copy section is built, hidden until the copy is present; none stays hidden; unknown stays hidden', async () => {
    for (const [status, shown] of [[{ state: 'none' }, false], [{ state: 'unknown', cause: 'x' }, false], [{ state: 'deleted' }, false], [{ state: 'present', deleteAfter: WHEN }, true]]) {
      const w = world({ mode: 'real' });
      w.w.copyStatus = status;
      const data = w.build();
      await settle();
      assert.equal(titles(data).at(-1), 'data-copy');
      assert.equal(data.element.byId('data-copy').hidden, !shown, JSON.stringify(status));
    }
    const noCopy = world({ mode: 'real', copy: null });
    assert.equal(titles(noCopy.build()).includes('data-copy'), false, 'real mode without a copy');
    const preview = world({ mode: 'preview' });
    assert.equal(titles(preview.build()).includes('data-copy'), false);
  });

  test('a bad option is a TypeError naming buildData and the field', () => {
    const w = world();
    const ok = { store: w.store, io: w.io, exporter: w.exporter, storage: w.storage, copy: null, mode: 'real' };
    assert.throws(() => buildData(null, ok), /^TypeError: buildData: doc/);
    assert.throws(() => buildData(w.dom.doc, null), /buildData: options/);
    for (const name of ['store', 'io', 'exporter', 'storage']) assert.throws(() => buildData(w.dom.doc, { ...ok, [name]: {} }), new RegExp(`buildData: ${name}`));
    assert.throws(() => buildData(w.dom.doc, { ...ok, copy: {} }), /buildData: copy/);
    assert.throws(() => buildData(w.dom.doc, { ...ok, copy: undefined }), /buildData: copy/);
    assert.throws(() => buildData(w.dom.doc, { ...ok, mode: 'x' }), /buildData: mode/);
    assert.throws(() => buildData(w.dom.doc, { ...ok, toast: 1 }), /buildData: toast/);
  });
});

describe('Storage (item 15)', () => {
  const sentences = (data) => ({
    usage: data.element.byClass('kv')[0],
    meter: data.element.byClass('meter')[0],
  });

  test('the usage line and the meter; persist() is not called on open', async () => {
    const w = world();
    const data = w.build();
    await settle();
    const { usage, meter } = sentences(data);
    assert.equal(usage.textContent, 'Used on this device: 11.8 MB of 953.7 MB');
    assert.equal(meter.getAttribute('aria-hidden'), 'true');
    assert.equal(meter.hidden, false);
    assert.equal(meter.children[0].style.map.get('width'), '1.2345678%');
    assert.equal(w.log.persists, 0, 'persist() only on the click');
    assert.ok(data.element.byClass('hint-line').some((p) => p.textContent.startsWith('Safari may delete this site\'s data after 7 days')));
  });

  test('an unavailable estimate says the browser does not say, and shows no meter; zero usage is an empty meter', async () => {
    const w = world({ storage: { estimate: { status: 'unavailable', cause: 'timeout' } } });
    const data = w.build();
    await settle();
    assert.equal(data.element.byClass('kv')[0].textContent, "Your browser doesn't say how much space is used.");
    assert.equal(data.element.byClass('meter')[0].hidden, true);
    const zero = world({ storage: { estimate: { status: 'ok', usage: 0, quota: 100 } } });
    const d2 = zero.build();
    await settle();
    assert.equal(d2.element.byClass('meter')[0].children[0].style.map.get('width'), '0%');
    const full = world({ storage: { estimate: { status: 'ok', usage: 500, quota: 100 } } });
    const d3 = full.build();
    await settle();
    assert.equal(d3.element.byClass('meter')[0].children[0].style.map.get('width'), '100%');
  });

  test('persisted(): granted (no Request), not granted (Request), unavailable timeout or error (unknown, Request), missing (no Request)', async () => {
    const cases = [
      [{ status: 'ok', persisted: true }, 'Persistent storage: granted', false],
      [{ status: 'ok', persisted: false }, 'Persistent storage: not granted', true],
      [{ status: 'unavailable', cause: 'timeout' }, 'Persistent storage: unknown', true],
      [{ status: 'unavailable', cause: 'error' }, 'Persistent storage: unknown', true],
      [{ status: 'unavailable', cause: 'missing' }, "This browser can't keep the site's data for good.", false],
    ];
    for (const [answer, text, request] of cases) {
      const w = world({ storage: { persisted: answer } });
      const data = w.build();
      await settle();
      const row = data.element.byClass('kv')[1];
      assert.ok(row.textContent.startsWith(text), `${JSON.stringify(answer)}: ${row.textContent}`);
      const b = btn(data, 'Request');
      assert.equal(b.parent.hidden, !request, JSON.stringify(answer));
    }
  });

  test('Request calls persist() once, only on the click, and maps each (status, cause) pair', async () => {
    const pairs = [
      [{ status: 'ok', persisted: true }, 'Persistent storage: granted', true],
      [{ status: 'ok', persisted: false }, 'The browser said no. It may allow it later, for example once the site is bookmarked or installed.', true],
      [{ status: 'unavailable', cause: 'timeout' }, "The browser didn't answer. It may be asking you in its address bar.", true],
      [{ status: 'unavailable', cause: 'error' }, "The browser didn't answer. It may be asking you in its address bar.", true],
      [{ status: 'unavailable', cause: 'missing' }, "This browser can't keep the site's data for good.", false],
    ];
    for (const [answer, text, again] of pairs) {
      const w = world({ storage: { persist: answer } });
      const data = w.build();
      await settle();
      assert.equal(w.log.persists, 0);
      const b = btn(data, 'Request');
      b.click();
      b.click();
      await settle();
      assert.equal(w.log.persists, 1, 'one call for two clicks');
      const shown = [data.element.byClass('kv')[1].textContent, ...data.element.byClass('hint-line').map((p) => p.textContent)].join('|');
      assert.ok(shown.includes(text), `${JSON.stringify(answer)}: ${shown}`);
      const granted = answer.status === 'ok' && answer.persisted;
      assert.equal(b.parent.hidden, granted || !again, JSON.stringify(answer));
    }
  });
});

describe('the persistent-storage Request: focus and announcement (FX8-7)', () => {
  test('when the Request button hides with its answer the focus moves to the readout, and the answer is said once in a polite status region', async () => {
    const cases = [
      [{ status: 'ok', persisted: true }, 'Persistent storage: granted', true],
      [{ status: 'unavailable', cause: 'missing' }, "This browser can't keep the site's data for good.", true],
      [{ status: 'ok', persisted: false }, 'The browser said no. It may allow it later, for example once the site is bookmarked or installed.', false],
    ];
    for (const [answer, text, moves] of cases) {
      const w = world({ storage: { persist: answer } });
      const data = w.build();
      await settle();
      const live = data.element.byClass('persist-live')[0];
      assert.ok(live, 'the status region exists before any click');
      assert.equal(live.getAttribute('role'), 'status');
      assert.equal(live.getAttribute('aria-live'), 'polite');
      assert.equal(live.textContent, '', 'silent until the answer');
      const b = btn(data, 'Request');
      b.focus();
      b.click();
      await settle();
      assert.equal(live.textContent, text, JSON.stringify(answer));
      const active = w.dom.doc.activeElement;
      if (moves) {
        assert.equal(b.parent.hidden, true);
        assert.ok(active !== null && active !== b && !b.parent.contains(active), 'the focus is not in the hidden cell');
        assert.equal(active.tabIndex, -1);
        assert.ok(data.element.byClass('kv').some((row) => row.contains(active)), 'the focus stays in the Storage rows');
      } else {
        assert.equal(active, b, 'the button stays, so does the focus');
      }
    }
  });
});

describe('Export and the switch (item 13)', () => {
  test('the button says Export all tasks with the dated file name; running shows Exporting… disabled with its reason and the click does nothing', async () => {
    const w = world();
    const data = w.build();
    const b = btn(data, 'Export all tasks');
    assert.match(b.byTag('small')[0].textContent, /^todo-list-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(off(b), false);
    b.click();
    assert.equal(w.log.runs, 1);
    w.exporter.setRunning(true);
    assert.equal(b.byClass('btn-text')[0].textContent, 'Exporting…');
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'An export is running.');
    assert.equal(b.getAttribute('aria-disabled'), 'true');
    assert.equal(b.getAttribute('disabled'), null, 'never the disabled attribute');
    assert.equal(b.disabled, false);
    const why = data.element.byId(b.getAttribute('aria-describedby'));
    assert.equal(why.textContent, 'An export is running.');
    b.click();
    assert.equal(w.log.runs, 1);
    w.exporter.setRunning(false);
    assert.equal(off(b), false);
    assert.equal(b.byClass('btn-text')[0].textContent, 'Export all tasks');
    assert.equal(b.getAttribute('aria-describedby'), null);
  });

  test('Export is off with the Export raw data reason when the list is unreadable and nothing is shown; with a shown list it works', async () => {
    const w = world();
    w.st.phase = 'read-only';
    w.st.readOnly = 'unreadable';
    w.w.raw = null;
    const data = w.build();
    const b = btn(data, 'Export all tasks');
    assert.equal(off(b), true);
    assert.match(b.getAttribute('title'), /Export raw data/);
    w.w.raw = '[{"id":"t_1"}]';
    w.emit('change');
    assert.equal(off(b), false);
  });

  test('the switch shows the stored setting (default on), writes only on a change, through mutateKey, and does not write at build', async () => {
    const w = world();
    const data = w.build();
    await settle();
    const sw = data.element.byTag('input').find((i) => i.getAttribute('role') === 'switch');
    assert.equal(sw.checked, true, 'default on');
    assert.equal(w.log.mutations.length, 0, 'no write at build');
    assert.equal(data.element.byTag('b').find((x) => x.id === sw.getAttribute('aria-labelledby')).textContent, 'Include attachments in exports');
    sw.checked = false;
    sw.fire('change');
    await settle();
    assert.equal(w.log.mutations.length, 1);
    assert.equal(w.log.mutations[0].key, KEYS.settings);
    assert.deepEqual(w.log.mutations[0].out, { includeAttachments: false });
    // the apply of a request that is already stored writes nothing
    w.w.settingsRaw = '{"includeAttachments":false}';
    sw.checked = false;
    sw.fire('change');
    await settle();
    assert.equal(w.log.mutations[1].out, null, 'the apply returns null when the value is stored');
    w.w.settingsRaw = '{"includeAttachments":false}';
    w.emit('change');
    assert.equal(sw.checked, false, 'follows the stored value');
  });

  test('a refused or failed write puts the switch back and shows the sentence', async () => {
    const w = world();
    w.w.mutateResult = { status: 'failed', cause: 'full' };
    const data = w.build();
    await settle();
    const sw = data.element.byTag('input').find((i) => i.getAttribute('role') === 'switch');
    sw.checked = false;
    sw.fire('change');
    await settle();
    assert.equal(sw.checked, true, 'put back');
    assert.deepEqual(w.log.toasts, [{ text: 'Nothing was changed: storage is full.', kind: 'error' }]);
  });

  test('the switch is disabled with a reason while the store is read-only or settings are malformed, and does not toggle or write', async () => {
    const ro = world();
    ro.st.phase = 'read-only';
    ro.st.readOnly = 'first-load';
    const d1 = ro.build();
    const sw1 = d1.element.byTag('input').find((i) => i.getAttribute('role') === 'switch');
    assert.equal(off(sw1), true);
    assert.equal(sw1.getAttribute('title'), "Settings can't be saved right now.");
    const click = sw1.click();
    assert.equal(click.defaultPrevented, true, 'a gated switch does not toggle');
    sw1.checked = false;
    sw1.fire('change');
    await settle();
    assert.equal(ro.log.mutations.length, 0);
    assert.equal(sw1.checked, true);

    const bad = world();
    bad.w.settingsState = 'malformed';
    bad.w.settingsRaw = '[1]';
    bad.st.groups[KEYS.settings] = 'malformed';
    const d2 = bad.build();
    const sw2 = d2.element.byTag('input').find((i) => i.getAttribute('role') === 'switch');
    assert.equal(off(sw2), true);
    assert.match(sw2.getAttribute('title'), /Reset them from the notice/);
  });
});

describe('Import', () => {
  test('the button opens the file chooser; it is disabled with a reason in first-load, schema-newer and with file storage down', async () => {
    const w = world();
    const data = w.build();
    const b = btn(data, 'Import a file…');
    b.click();
    const input = w.dom.doc.body.byTag('input')[0];
    assert.equal(input.type, 'file');
    assert.equal(input.clicks, 1);
    for (const [patch, text] of [
      [{ phase: 'read-only', readOnly: 'first-load' }, "A safety backup couldn't be saved, so nothing can be changed."],
      [{ phase: 'read-only', readOnly: 'schema-newer' }, 'A newer version of the app saved your tasks. Reload this page to update.'],
      [{ phase: 'ready', readOnly: null, files: 'failed' }, "File storage isn't available right now, so files actions can't be used."],
      [{ phase: 'closed', readOnly: null, files: 'available' }, 'Reload the page to go on.'.length > 0 ? undefined : ''],
    ]) {
      Object.assign(w.st, { phase: 'ready', readOnly: null, files: 'available' }, patch);
      w.emit('state');
      assert.equal(off(b), true, JSON.stringify(patch));
      if (text !== undefined) assert.equal(b.getAttribute('title'), text);
      b.click();
      assert.equal(input.clicks, 1, 'a disabled button opens nothing');
    }
    Object.assign(w.st, { phase: 'read-only', readOnly: 'unreadable', files: 'available' });
    w.emit('state');
    assert.equal(off(b), false, 'the unreadable store may still import (Replace)');
  });
});

describe('Completed tasks (item 17)', () => {
  const textOf = (data) => data.element.byClass('completed-text')[0].textContent;

  test('the count, the held and the shared rows; the button disabled at 0 with "Nothing to clear."', async () => {
    const w = world();
    const data = w.build();
    const b = btn(data, 'Clear completed');
    assert.equal(textOf(data), 'Completed tasks: 0');
    assert.deepEqual(b.className.split(' ').sort(), ['danger-btn', 'ghost-btn', 'small'], "F3's ghost danger button (FX8-9)");
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'Nothing to clear.');
    w.w.views = [
      view({ id: 'a', index: 0 }), view({ id: 'b', index: 1 }),
      view({ id: 'held', index: 2, clearable: false, clearHeld: true, holdsInline: true }),
      view({ id: 'dup', index: 3 }), view({ id: 'dup', index: 4 }),
      view({ id: undefined, index: 5, title: 'twin' }), view({ id: undefined, index: 6, title: 'twin' }),
      view({ id: 'active', index: 7, completed: false, clearable: false }),
    ];
    w.emit('change');
    assert.equal(textOf(data), "Completed tasks: 2" + "1 stay: their files aren't in storage yet." + '4 stay: they share an id with another task; the classic version can clear them.');
    assert.equal(off(b), false);
  });

  test('the click builds the targets from the fresh views: repeated ids and id-less twins are never targets; an id-less view without a twin is { index }', async () => {
    const w = world();
    const data = w.build();
    w.w.views = [view({ id: 'a', index: 0 }), view({ id: 'dup', index: 1 }), view({ id: 'dup', index: 2 }), view({ id: undefined, index: 3, title: 'twin' }), view({ id: undefined, index: 4, title: 'twin' }), view({ id: undefined, index: 5, title: 'alone' })];
    w.emit('change');
    // the list moves between the render and the click: the targets are the fresh ones
    w.w.views = [view({ id: 'a', index: 0 }), view({ id: 'z', index: 1 }), view({ id: 'dup', index: 2 }), view({ id: 'dup', index: 3 }), view({ id: undefined, index: 4, title: 'alone' })];
    btn(data, 'Clear completed').click();
    await settle();
    assert.deepEqual(w.log.clears, [{ targets: ['a', 'z', { index: 4 }] }]);
  });

  test('the toast says how many were cleared with Undo; Undo goes through undoRemoval (reinsertItems of the removed) and says its result', async () => {
    const removed = [{ id: 'a', json: '{"id":"a"}', before: [], after: [] }, { id: 'z', json: '{"id":"z"}', before: [], after: [] }];
    const w = world();
    w.w.clearResult = { status: 'written', removed, skipped: ['held'] };
    const data = w.build();
    w.w.views = [view({ id: 'a', index: 0 })];
    w.emit('change');
    btn(data, 'Clear completed').click();
    await settle();
    const t = w.log.toasts.at(-1);
    assert.equal(t.text, "Cleared 2 completed tasks; 1 kept: their files aren't in storage yet");
    assert.equal(t.action.label, 'Undo');
    assert.equal(t.action.undo, true);
    await t.action.run();
    assert.deepEqual(w.log.reinserts, [removed]);
  });

  test('a refusal is an error toast without Undo; a noop with nothing removed says Nothing to clear.', async () => {
    const w = world();
    w.w.views = [view({ id: 'a', index: 0 })];
    w.w.clearResult = { status: 'failed', cause: 'full' };
    const data = w.build();
    btn(data, 'Clear completed').click();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, "Couldn't save: browser storage is full. Nothing was changed. Export your tasks (Ctrl+S) to keep a copy.");
    assert.equal(w.log.toasts.at(-1).action, undefined);
    w.w.clearResult = { status: 'noop', removed: [], skipped: [] };
    btn(data, 'Clear completed').click();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, 'Nothing to clear.');
  });

  test('two clicks in one tick make one clearCompleted; read-only gates it with the store\'s reason', async () => {
    const w = world();
    w.w.views = [view({ id: 'a', index: 0 })];
    const data = w.build();
    const b = btn(data, 'Clear completed');
    b.click();
    b.click();
    await settle();
    assert.equal(w.log.clears.length, 1);
    w.st.phase = 'read-only';
    w.st.readOnly = 'schema-newer';
    w.emit('state');
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'A newer version of the app saved your tasks. Reload this page to update.');
  });
});

describe('Past & dismissed events (v1.4.0, item 16)', () => {
  const NOW = new Date(2026, 11, 19, 10, 0).getTime();
  const at = (d, h, mi) => new Date(2026, 11, d, h, mi).getTime();
  const ev = (over = {}) => view({ kind: 'event', clearable: false, clearHeld: false, completed: false, due: '2026-12-25', dueTime: '', endTime: '', undated: false, ...over });
  const textOf = (data) => data.element.byClass('completed-text')[1].textContent;
  const clearBtn = (data) => btn(data, 'Clear past & dismissed events');
  const events = (w) => { w.w.views = [
    ev({ id: 'dis', index: 0, completed: true }), // dismissed, upcoming
    ev({ id: 'over', index: 1, due: '2026-12-18', dueTime: '09:00', endTime: '10:00' }), // over
    ev({ id: 'later', index: 2, due: '2026-12-23' }), // upcoming, kept
    ev({ id: 'undated', index: 3, due: '', undated: true }), // undated, never over
    view({ id: 'done', index: 4, completed: true, kind: 'task', clearable: true }), // a completed task
    ev({ id: 'note', index: 5, kind: 'task', completed: true }), // an unknown kind shows as a task
  ]; };

  afterEach(() => mock.timers.reset());

  test('the second row of the Completed tasks section: the count over isPastEvent, then what stays and why; the button is disabled at 0 with "Nothing to clear."', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world();
    const data = w.build();
    const b = clearBtn(data);
    assert.deepEqual(titles(data), ['data-storage', 'data-export', 'data-import', 'data-completed', 'data-backups'], 'no new section');
    assert.equal(data.element.byClass('completed-text').length, 2);
    assert.equal(textOf(data), 'Past & dismissed events: 0');
    assert.deepEqual(b.className.split(' ').sort(), ['danger-btn', 'ghost-btn', 'small'], "ghost danger as Clear completed's");
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'Nothing to clear.');
    events(w);
    w.w.views.push(
      ev({ id: 'held', index: 6, completed: true, holdsInline: true }),
      ev({ id: 'dup', index: 7, completed: true }), ev({ id: 'dup', index: 8, due: '2026-12-01' }),
      ev({ id: undefined, index: 9, title: 'twin', completed: true }), ev({ id: undefined, index: 10, title: 'twin', completed: true }),
    );
    w.emit('change');
    assert.equal(textOf(data), 'Past & dismissed events: 2' + "1 kept: their files aren't in storage yet." + '4 stay: they share an id with another item; the classic version can delete them.');
    assert.equal(off(b), false);
    assert.equal(data.element.byClass('completed-text')[0].textContent, 'Completed tasks: 1', "Clear completed's row counts tasks only, as before");
  });

  test('the click builds the targets from the fresh views at Date.now(): past events only, without the held and the repeated; an id-less one is { index }', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world();
    const data = w.build();
    events(w);
    w.w.views.push(
      ev({ id: 'held', index: 6, completed: true, holdsInline: true }),
      ev({ id: 'dup', index: 7, completed: true }), ev({ id: 'dup', index: 8, completed: true }),
      ev({ id: undefined, index: 9, title: 'alone', completed: true }),
    );
    w.emit('change');
    // the list and the clock move between the paint and the click: the targets are the fresh ones
    mock.timers.setTime(at(24, 0, 1));
    w.w.views = [ev({ id: 'later', index: 0, due: '2026-12-23' }), ev({ id: 'dis', index: 1, completed: true }), view({ id: 'done', index: 2, kind: 'task', clearable: true }), ev({ id: 'x', index: 3, due: '2026-12-31' }), ev({ id: undefined, index: 4, title: 'alone', completed: true }),
      ev({ id: 'dup', index: 5, completed: true }), ev({ id: 'dup', index: 6, completed: true }), ev({ id: undefined, index: 7, title: 'twin', completed: true }), ev({ id: undefined, index: 8, title: 'twin', completed: true }), ev({ id: 'held', index: 9, completed: true, holdsInline: true })];
    clearBtn(data).click();
    await settle();
    assert.deepEqual(w.log.eventClears, [{ targets: ['later', 'dis', { index: 4 }] }], 'later (a date-only event of the 23rd) is over at the click, at the next midnight');
    assert.deepEqual(w.log.clears, [], 'not clearCompleted');
  });

  test('the toast says how many were cleared with Undo; Undo goes through undoRemoval; the row is repainted after the clear', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const removed = [{ id: 'dis', json: '{"id":"dis"}', before: [], after: [] }, { id: 'over', json: '{"id":"over"}', before: [], after: [] }];
    const w = world();
    w.w.clearEventsResult = { status: 'written', removed, skipped: ['held'] };
    const data = w.build();
    events(w);
    w.emit('change');
    clearBtn(data).click();
    w.w.views = [ev({ id: 'later', index: 0, due: '2026-12-23' })]; // what the store holds afterwards
    await settle();
    const t = w.log.toasts.at(-1);
    assert.equal(t.text, "Cleared 2 past or dismissed events; 1 kept: their files aren't in storage yet");
    assert.equal(t.action.label, 'Undo');
    assert.equal(t.action.undo, true);
    assert.equal(textOf(data), 'Past & dismissed events: 0');
    await t.action.run();
    assert.deepEqual(w.log.reinserts, [removed]);
  });

  test('FX10-8: a twin the store kept (result.shared) is told in its own clause, a held one in the files clause', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world();
    w.w.clearEventsResult = { status: 'written', removed: [{ id: 'over', json: '{"id":"over"}', before: [], after: [] }], skipped: ['held'], shared: ['dup', null] };
    const data = w.build();
    events(w);
    w.emit('change');
    clearBtn(data).click();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, "Cleared 1 past or dismissed event; 1 kept: their files aren't in storage yet; 2 stay: they share an id with another item");
  });

  test('a refusal is an error toast without Undo; nothing removed says Nothing to clear.; two clicks in one tick make one call; read-only gates it with the store\'s reason', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world();
    events(w);
    w.w.clearEventsResult = { status: 'failed', cause: 'full' };
    const data = w.build();
    const b = clearBtn(data);
    b.click();
    b.click();
    await settle();
    assert.equal(w.log.eventClears.length, 1);
    assert.equal(w.log.toasts.at(-1).text, "Couldn't save: browser storage is full. Nothing was changed. Export your tasks (Ctrl+S) to keep a copy.");
    assert.equal(w.log.toasts.at(-1).action, undefined);
    w.w.clearEventsResult = { status: 'noop', removed: [], skipped: [] };
    b.click();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, 'Nothing to clear.');
    w.st.phase = 'read-only';
    w.st.readOnly = 'schema-newer';
    w.emit('state');
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'A newer version of the app saved your tasks. Reload this page to update.');
  });

  test('the row follows the store: an event that goes over is counted at the next change, and the button is enabled', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world();
    w.w.views = [ev({ id: 'e', index: 0, due: '2026-12-19', dueTime: '12:00', endTime: '13:00' })];
    const data = w.build();
    assert.equal(textOf(data), 'Past & dismissed events: 0');
    assert.equal(off(clearBtn(data)), true);
    mock.timers.setTime(at(19, 13, 0));
    w.emit('change');
    assert.equal(textOf(data), 'Past & dismissed events: 1');
    assert.equal(off(clearBtn(data)), false);
  });

  test('FX10-3: the row and the button follow the page\'s clock with no store event: an event that goes over is counted and its Clear enabled; dispose unsubscribes', () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world();
    w.w.views = [ev({ id: 'e', index: 0, due: '2026-12-19', dueTime: '12:00', endTime: '13:00' })];
    const data = w.build();
    assert.equal(w.clockFns.size, 1, 'one registration with the page\'s clock');
    assert.equal(textOf(data), 'Past & dismissed events: 0');
    assert.equal(off(clearBtn(data)), true);
    assert.equal(clearBtn(data).getAttribute('title'), 'Nothing to clear.');
    mock.timers.setTime(at(19, 13, 0)); // the end passes: no write, so no store event
    w.tickClock();
    assert.equal(textOf(data), 'Past & dismissed events: 1');
    assert.equal(off(clearBtn(data)), false);
    assert.equal(clearBtn(data).getAttribute('title'), null);
    data.dispose();
    assert.equal(w.clockFns.size, 0, 'dispose unsubscribes');
  });

  test('buildData: onClock is optional and must be a function', () => {
    const w = world();
    const data = w.build();
    data.dispose();
    const probe = (onClock) => { const dom = createFakeUiDom(); return buildData(dom.doc, { store: w.store, io: w.io, exporter: w.exporter, storage: w.storage, copy: null, mode: 'preview', onClock }); };
    assert.throws(() => probe(5), /^TypeError: buildData: onClock must be a function/);
    probe(undefined).dispose();
  });

  test('buildData needs clearPastEvents on the store', () => {
    const w = world();
    delete w.store.clearPastEvents;
    assert.throws(() => w.build(), /^TypeError: buildData: store must be a store/);
  });
});

describe('Backups (item 18)', () => {
  const rows = (data) => data.element.byClass('backup-row');
  const label = (row) => row.byClass('backup-label')[0].textContent;
  const seed = (w) => {
    w.w.backups = {
      complete: true,
      backups: [
        rec({ id: 'b_daily_3', kind: 'daily', createdAt: WHEN + 2 }),
        rec({ id: 'b_prerelease_2', kind: 'prerelease', app: '1.3.6', createdAt: WHEN + 1, size: 5000000 }),
        rec({ id: 'b_pre2_1', kind: 'pre2', app: '1.3.0', createdAt: WHEN }),
      ],
      unreadable: ['b_junk_9'],
    };
  };

  test('rows newest first with label, date, made by, count and size; an unreadable key is a row with Delete only', async () => {
    const w = world();
    seed(w);
    const data = w.build();
    await settle();
    await settle();
    const r = rows(data);
    assert.equal(r.length, 4);
    assert.deepEqual(r.slice(0, 3).map(label), ['Daily', 'Before 1.3.6', 'Before the new version']);
    assert.equal(r[0].byClass('backup-meta')[0].textContent, 'Dec 20, 2026, 14:03 · made by 1.3.7 · 12 tasks · 2 KB');
    assert.equal(r[1].byClass('backup-meta')[0].textContent, 'Dec 20, 2026, 14:03 · made by 1.3.6 · 12 tasks · 4.8 MB');
    assert.equal(label(r[3]), "A backup that can't be read");
    assert.deepEqual(r[3].byTag('button').map((b) => b.textContent), ['Delete']);
    assert.deepEqual(r[0].byTag('button').map((b) => b.textContent), ['Restore', 'Export', 'Delete']);
    assert.deepEqual(r[0].byTag('button').map((b) => b.getAttribute('aria-label')), [
      'Restore Daily, Dec 20, 2026, 14:03', 'Export Daily, Dec 20, 2026, 14:03', 'Delete Daily, Dec 20, 2026, 14:03',
    ]);
    assert.equal(r[1].byTag('button')[0].getAttribute('aria-label'), 'Restore Before 1.3.6, Dec 20, 2026, 14:03');
  });

  test('none: the no-backups sentence; incomplete: the cannot-list sentence', async () => {
    const w = world();
    const data = w.build();
    await settle();
    assert.equal(data.element.byClass('backup-list')[0].textContent, 'No backups yet. One is saved before each update, import and restore, and once a day.');
    const bad = world();
    bad.w.backups = { complete: false, backups: [], unreadable: [] };
    const d2 = bad.build();
    await settle();
    assert.equal(d2.element.byClass('backup-list')[0].textContent, "Your backups can't be listed right now.");
  });

  test('counts load one at a time in list order, show "…" until known, and unreadable ones say so', async () => {
    const w = world();
    seed(w);
    const gates = [deferred(), deferred(), deferred()];
    let n = 0;
    w.gate.summaries = () => gates[n++].promise;
    const data = w.build();
    await settle();
    assert.deepEqual(w.log.summaries, ['b_daily_3'], 'only the first is asked');
    assert.deepEqual(data.element.byClass('backup-count').map((c) => c.textContent), ['…', '…', '…']);
    gates[0].resolve({ status: 'ok', count: 7, tasks: 'ok' });
    await settle();
    assert.deepEqual(w.log.summaries, ['b_daily_3', 'b_prerelease_2'], 'one at a time, in order');
    gates[1].resolve({ status: 'ok', count: null, tasks: 'unreadable' });
    await settle();
    gates[2].resolve({ status: 'failed' });
    await settle();
    assert.deepEqual(data.element.byClass('backup-count').map((c) => c.textContent), ['7 tasks', "tasks can't be read", 'tasks not counted']);
  });

  test('dispose stops the counts and every subscription', async () => {
    const w = world();
    seed(w);
    const gates = [deferred(), deferred(), deferred()];
    let n = 0;
    w.gate.summaries = () => gates[n++].promise;
    const data = w.build();
    await settle();
    assert.equal(w.log.subs, 2);
    assert.equal(w.exporter.listeners(), 1);
    data.dispose();
    assert.equal(w.log.unsubs, 2);
    assert.equal(w.exporter.listeners(), 0);
    gates[0].resolve({ status: 'ok', count: 7, tasks: 'ok' });
    await settle();
    assert.deepEqual(w.log.summaries, ['b_daily_3'], 'no second count after dispose');
    assert.equal(data.element.byClass('backup-count')[0].textContent, '…');
    data.dispose();
    assert.equal(w.log.unsubs, 2, 'a second dispose does nothing');
  });

  test('gates: Restore off in first-load and schema-newer, Delete off only in schema-newer, everything off with file storage down; unreadable allows both', async () => {
    const w = world();
    seed(w);
    const data = w.build();
    await settle();
    const first = rows(data)[0].byTag('button');
    const [restore, exp, del] = first;
    const set = (patch) => { Object.assign(w.st, { phase: 'ready', readOnly: null, files: 'available' }, patch); w.emit('state'); };
    const states = () => [off(restore), off(exp), off(del)];
    assert.deepEqual(states(), [false, false, false]);
    set({ phase: 'read-only', readOnly: 'first-load' });
    assert.deepEqual(states(), [true, false, false]);
    set({ phase: 'read-only', readOnly: 'schema-newer' });
    assert.deepEqual(states(), [true, false, true]);
    assert.equal(del.getAttribute('title'), 'A newer version of the app saved your tasks. Reload this page to update.');
    set({ phase: 'read-only', readOnly: 'unreadable' });
    assert.deepEqual(states(), [false, false, false]);
    set({ files: 'failed' });
    assert.deepEqual(states(), [true, true, true]);
    assert.equal(restore.getAttribute('title'), "File storage isn't available right now, so files actions can't be used.");
    // the unreadable row's Delete follows the same gate
    const junkDelete = rows(data)[3].byTag('button')[0];
    assert.equal(off(junkDelete), true);
    set({ phase: 'read-only', readOnly: 'schema-newer' });
    assert.equal(off(junkDelete), true);
    set({ phase: 'read-only', readOnly: 'first-load' });
    assert.equal(off(junkDelete), false);
  });

  test('Delete asks first (the pre2 sentence for pre2), then deletes, refreshes, toasts and focuses the Backups heading; Cancel deletes nothing', async () => {
    const w = world();
    seed(w);
    const data = w.build();
    await settle();
    const pre2Delete = rows(data)[2].byTag('button')[2];
    w.setConfirm(false);
    pre2Delete.click();
    await settle();
    assert.equal(w.log.deletes.length, 0);
    assert.equal(w.log.confirms[0].title, 'Delete this backup?');
    assert.equal(w.log.confirms[0].danger, true);
    assert.equal(w.log.confirms[0].text, 'Before the new version, Dec 20, 2026, 14:03. Its files are kept for 24 hours, then removed if nothing else uses them. This copy from before the new version first ran is never made again.');
    w.setConfirm(true);
    w.w.backups = { complete: true, backups: [rec({ id: 'b_daily_3' })], unreadable: [] };
    rows(data)[0].byTag('button')[2].click();
    await settle();
    await settle();
    assert.equal(w.log.confirms[1].text.includes('never made again'), false, 'the pre2 sentence is for pre2 only');
    assert.deepEqual(w.log.deletes, ['b_daily_3']);
    assert.deepEqual(w.log.toasts.at(-1), { text: 'Backup deleted.', kind: 'info' });
    assert.equal(rows(data).length, 1, 'the list refreshed');
    assert.equal(w.dom.doc.activeElement.id, 'data-backups');
  });

  test('a missing backup refreshes the list; a failed delete is an error toast and the row stays', async () => {
    const w = world();
    seed(w);
    const data = w.build();
    await settle();
    w.w.deleteResult = { status: 'missing' };
    rows(data)[0].byTag('button')[2].click();
    await settle();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, 'This backup is gone.');
    w.w.deleteResult = { status: 'failed', cause: 'full' };
    rows(data)[0].byTag('button')[2].click();
    await settle();
    await settle();
    assert.deepEqual(w.log.toasts.at(-1), { text: 'Nothing was deleted: storage is full.', kind: 'error' });
  });

  test('Export saves the file under the name io gives and toasts; a missing backup or a refusal is an error toast', async () => {
    const w = world();
    seed(w);
    const data = w.build();
    await settle();
    const exportBtn = rows(data)[0].byTag('button')[1];
    exportBtn.click();
    await settle();
    assert.deepEqual(w.log.exports, ['b_daily_3']);
    assert.deepEqual(w.log.saves, ['todo-backup-daily-2026-12-20.json']);
    assert.deepEqual(w.log.toasts.at(-1), { text: 'Exported todo-backup-daily-2026-12-20.json', kind: 'info' });
    w.w.exportResult = { status: 'refused', reason: 'files' };
    exportBtn.click();
    await settle();
    assert.equal(w.log.toasts.at(-1).kind, 'error');
    assert.equal(w.log.saves.length, 1);
    w.w.exportResult = { status: 'ok', name: 'todo-backup-daily-2026-12-20.json', blob: new Blob(['{}']), unreadable: ['a.png'], skipped: [] };
    exportBtn.click();
    await settle();
    assert.equal(w.log.dialogs.at(-1).title, 'Exported, with gaps');
  });

  test('Restore opens the restore flow: a refused preview is its error toast', async () => {
    const w = world();
    seed(w);
    const data = w.build();
    await settle();
    rows(data)[1].byTag('button')[0].click();
    await settle();
    assert.equal(w.log.restoreOf, 'b_prerelease_2');
    assert.equal(w.log.toasts.at(-1).text, "This backup's tasks can't be read. Export it to keep its raw data.");
  });

  test('two clicks on Restore while its preview is out lead to one preview; the guard ends with the flow (FX8-10)', async () => {
    const w = world();
    seed(w);
    let release;
    w.gate.restore = new Promise((resolve) => { release = resolve; });
    const data = w.build();
    await settle();
    const restore = rows(data)[1].byTag('button')[0];
    restore.click();
    restore.click();
    await settle();
    assert.equal(w.log.restores, 1, 'one previewRestore for two clicks');
    release();
    await settle();
    assert.equal(w.log.restores, 1);
    w.gate.restore = undefined;
    restore.click();
    await settle();
    assert.equal(w.log.restores, 2, 'a later click starts a new flow');
  });
});

describe('the preview copy row (item 19)', () => {
  const present = (w) => { w.w.copyStatus = { state: 'present', deleteAfter: new Date(2027, 0, 19).getTime() }; };

  test('shows its date; Export saves the copy file and toasts; a refusal is an error toast', async () => {
    const w = world({ mode: 'real' });
    present(w);
    const data = w.build();
    await settle();
    assert.equal(data.element.byClass('copy-text')[0].textContent, 'Your copy from trying the new version at /next.html. It is deleted automatically on Jan 19, 2027.');
    btn(data, 'Export').click();
    await settle();
    assert.deepEqual(w.log.saves, ['todo-preview-copy-2026-12-20.json']);
    w.w.copyExport = { status: 'refused', reason: 'gone' };
    btn(data, 'Export').click();
    await settle();
    assert.deepEqual(w.log.toasts.at(-1), { text: 'The preview copy is gone already.', kind: 'error' });
  });

  test('a copy without a date says "later"', async () => {
    const w = world({ mode: 'real' });
    w.w.copyStatus = { state: 'present', deleteAfter: null };
    const data = w.build();
    await settle();
    assert.equal(data.element.byClass('copy-text')[0].textContent, 'Your copy from trying the new version at /next.html. It is deleted automatically later.');
  });

  test('Delete now asks the copy question first; Cancel deletes nothing; held says to close the preview tab; deleted hides the section', async () => {
    const w = world({ mode: 'real' });
    present(w);
    const data = w.build();
    await settle();
    w.setConfirm(false);
    btn(data, 'Delete now').click();
    await settle();
    assert.equal(w.log.copyRemoves, undefined, 'no deletion without the confirm');
    assert.equal(w.log.confirms[0].title, 'Delete the preview copy?');
    assert.equal(w.log.confirms[0].danger, true);
    assert.equal(w.log.confirms[0].text, "It holds the tasks, files and settings you had in the preview. Tasks you added only there are lost unless you export them first. Your real tasks aren't touched.");
    w.setConfirm(true);
    w.w.copyRemove = { status: 'refused', reason: 'held' };
    btn(data, 'Delete now').click();
    await settle();
    assert.equal(w.log.copyRemoves, 1);
    assert.deepEqual(w.log.toasts.at(-1), { text: 'Close the preview tab first: it is open in another tab.', kind: 'error' });
    assert.equal(data.element.byId('data-copy').hidden, false);
    w.w.copyRemove = { status: 'deleted' };
    btn(data, 'Delete now').click();
    await settle();
    assert.equal(w.log.toasts.at(-1).text, 'The preview copy is deleted.');
    assert.equal(data.element.byId('data-copy').hidden, true);
  });
});

describe('Stored files (v1.7.3)', () => {
  const NOW = new Date(2026, 11, 25, 14, 5).getTime();
  const LATER = new Date(2026, 11, 26, 14, 5).getTime();
  const MB = 1024 * 1024;
  const INTRO = 'Unused files: files left behind by older versions, that no task, saved tile, default icon or backup uses.';
  const YOUNG = 'Unused files: 12 (4.2 MB), found Dec 25, 2026, 14:05.';
  const WAIT = 'You can delete them after Dec 26, 2026, 14:05.';
  const look = (scannedAt = NOW) => ({ count: 12, bytes: 4.2 * MB, scannedAt, readyAt: scannedAt + 24 * 3600 * 1000 });
  const info = (over = {}) => ({ waiting: { count: 0, bytes: 0, after: null }, found: null, reason: null, ...over });

  afterEach(() => mock.timers.reset());

  /** A real-mode panel at `NOW` (the clock fixed: only `Date` is mocked), built and answered. */
  async function open(over = {}, at = NOW) {
    mock.timers.enable({ apis: ['Date'], now: at });
    const w = world({ mode: 'real', copy: null });
    Object.assign(w.w, over);
    const data = w.build();
    await settle();
    return { w, data, find: () => btn(data, 'Find unused files') ?? btn(data, 'Looking…'), del: () => btn(data, 'Delete unused files') ?? btn(data, 'Checking…') };
  }
  const buttons = (data) => data.element.byTag('button').filter((b) => ['Find unused files', 'Looking…', 'Delete unused files', 'Checking…'].includes(b.textContent));
  const shown = (data) => buttons(data).filter((b) => !b.hidden).map((b) => b.textContent);
  const cellsOf = (data, row) => data.element.byTag('span').filter((s) => s.getAttribute('data-row') === row);
  const unused = (data) => cellsOf(data, 'unused')[0];
  const waitingLine = (data) => cellsOf(data, 'waiting')[0];
  const filesHeading = (data) => data.element.byId('data-files');
  const reasonOf = (data, el) => {
    const id = el.getAttribute('aria-describedby');
    return id === null ? null : data.element.byId(id).textContent;
  };

  test('real mode: the section after Backups and before Preview copy; preview mode has none and never asks', async () => {
    const w = world({ mode: 'real' });
    w.w.copyStatus = { state: 'present', deleteAfter: WHEN };
    const data = w.build();
    await settle();
    assert.deepEqual(titles(data), ['data-storage', 'data-export', 'data-import', 'data-completed', 'data-backups', 'data-files', 'data-copy']);
    const heading = filesHeading(data);
    assert.equal(heading.textContent, 'Stored files');
    assert.equal(heading.tabIndex, -1);
    assert.equal(heading.className, 'sec-title');
    const preview = world({ mode: 'preview' });
    const d2 = preview.build();
    await settle();
    preview.emit('change');
    await settle();
    assert.equal(titles(d2).includes('data-files'), false);
    assert.equal(cellsOf(d2, 'unused').length, 0);
    assert.equal(preview.log.infos, 0);
  });

  test('the three store calls are required in real mode only', () => {
    for (const name of ['cleanupInfo', 'findUnusedFiles', 'deleteUnusedFiles']) {
      const w = world({ mode: 'real' });
      delete w.store[name];
      assert.throws(() => w.build(), /^TypeError: buildData: store must be a store/, name);
      const p = world({ mode: 'preview' });
      delete p.store[name];
      assert.doesNotThrow(() => p.build(), name);
    }
  });

  test('the rows are hidden until cleanupInfo first answers; then both show, with one button', async () => {
    mock.timers.enable({ apis: ['Date'], now: NOW });
    const w = world({ mode: 'real' });
    const answer = deferred();
    w.gate.info = () => answer.promise;
    const data = w.build();
    await settle();
    const rows = () => [waitingLine(data).parent, unused(data).parent];
    assert.deepEqual(rows().map((r) => r.hidden), [true, true]);
    answer.resolve(info({ waiting: { count: 1, bytes: 1.2 * MB, after: LATER } }));
    await settle();
    assert.deepEqual(rows().map((r) => r.hidden), [false, false]);
    assert.equal(waitingLine(data).textContent, 'Files waiting to be deleted: 1 (1.2 MB). It goes after Dec 26, 2026, 14:05, unless something uses it again.');
    assert.equal(unused(data).textContent, INTRO);
    assert.deepEqual(shown(data), ['Find unused files']);
  });

  test('a recorded look: Delete only, off with the date until a day has passed; a clock wake opens it with no new read', async () => {
    const { w, data, del } = await open({ info: info({ found: look() }) });
    assert.deepEqual(shown(data), ['Delete unused files']);
    assert.equal(unused(data).textContent, `${YOUNG} ${WAIT}`);
    assert.equal(off(del()), true);
    assert.equal(del().getAttribute('title'), WAIT);
    assert.equal(reasonOf(data, del()), WAIT);
    del().click();
    await settle();
    assert.equal(w.log.confirms.length, 0, 'a disabled button asks nothing');
    const reads = w.log.infos;
    mock.timers.setTime(LATER);
    w.tickClock();
    await settle();
    assert.equal(off(del()), false);
    assert.equal(unused(data).textContent, YOUNG);
    assert.equal(w.log.infos, reads, 'no storage read at a clock wake');
  });

  test('every reason of the gate is on the button and in the row: the store, the file store, an outdated tab, then the last answer', async () => {
    const { w, data, find, del } = await open();
    const expect = (text, button = find()) => {
      assert.equal(off(button), true, text);
      assert.equal(button.getAttribute('title'), text);
      assert.equal(reasonOf(data, button), text);
      assert.ok(unused(data).textContent.endsWith(` ${text}`), `${unused(data).textContent} :: ${text}`);
    };
    for (const reason of CLEANUP_STOPS) {
      w.w.info = info({ reason });
      w.emit('change');
      await settle();
      expect(cleanupStopText(reason, { groups: w.st.groups }));
      find().click();
      await settle();
    }
    assert.equal(w.log.finds, 0, 'a disabled button looks for nothing');
    w.st.groups = { ...w.st.groups, [KEYS.tiles]: 'malformed' };
    w.w.info = info({ reason: 'tiles' });
    w.emit('change');
    await settle();
    expect("Your saved tiles can't be read. Reset them from the notice above the list.");

    // the store, the files and the outdated tab come from state() at once, before what the last answer said
    w.w.info = info({ reason: 'marker', found: look() });
    w.emit('change');
    await settle();
    expect(cleanupStopText('marker'), del());
    const reads = w.log.infos;
    w.st.outdated = true;
    w.emit('state');
    expect('This tab runs an older version of the app. Reload it first.', del());
    assert.equal(unused(data).textContent.includes('You can delete'), false, 'a stop takes the date\'s place');
    w.st.files = 'failed';
    w.emit('state');
    expect("File storage isn't available right now, so files actions can't be used.", del());
    Object.assign(w.st, { phase: 'read-only', readOnly: 'schema-newer' });
    w.emit('state');
    expect('A newer version of the app saved your tasks. Reload this page to update.', del());
    assert.equal(w.log.infos, reads, 'no storage read on state');
  });

  test('a look: Looking… with that as its reason, the focus stays; then Delete shows and the heading takes the focus', async () => {
    const { w, data, find } = await open();
    const answer = deferred();
    w.gate.find = () => answer.promise;
    const b = find();
    b.focus();
    b.click();
    assert.equal(b.textContent, 'Looking…');
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'Looking…');
    assert.equal(w.dom.doc.activeElement, b);
    b.click();
    b.click();
    assert.equal(w.log.finds, 1);
    w.w.info = info({ found: look() });
    answer.resolve({ status: 'written', count: 12, bytes: 4.2 * MB, scannedAt: NOW });
    await settle();
    assert.deepEqual(w.log.toasts, [{ text: 'Found 12 unused files (4.2 MB).', kind: 'info' }]);
    assert.deepEqual(shown(data), ['Delete unused files']);
    assert.equal(w.dom.doc.activeElement, filesHeading(data));
    assert.equal(b.textContent, 'Find unused files');
  });

  test('none found: "No unused files." and Find stays, with the focus; a stop from the core is its sentence in the toast', async () => {
    const { w, data, find } = await open();
    const b = find();
    b.focus();
    b.click();
    await settle();
    assert.equal(unused(data).textContent, 'No unused files.');
    assert.deepEqual(shown(data), ['Find unused files']);
    assert.equal(off(b), false);
    assert.equal(w.dom.doc.activeElement, b);
    assert.deepEqual(w.log.toasts, [{ text: 'No unused files.', kind: 'info' }]);
    w.w.findResult = { status: 'refused', reason: 'seal' };
    b.click();
    await settle();
    assert.deepEqual(w.log.toasts.at(-1), { text: 'An older tab just changed your tasks. Reload the page.', kind: 'error' });
    assert.equal(unused(data).textContent, INTRO, 'a refused look is not a "none found"');
  });

  test('the press: the question, then the row\'s date to the store, Checking…, the toast, "no look" and the heading', async () => {
    const { w, data, del } = await open({ info: info({ found: look() }) }, LATER);
    const answer = deferred();
    w.gate.press = () => answer.promise;
    const b = del();
    b.focus();
    w.setConfirm(false);
    b.click();
    await settle();
    assert.deepEqual(w.log.presses, [], 'Cancel presses nothing');
    assert.equal(b.textContent, 'Delete unused files');
    assert.deepEqual(w.log.confirms[0], {
      title: 'Delete 12 unused files?',
      text: "When they were found (Dec 25, 2026, 14:05), nothing in the app used these files (4.2 MB). Each one is checked again now. Those still unused are kept for 24 more hours, then deleted if nothing uses them. This can't be undone.",
      confirmLabel: 'Delete', cancelLabel: 'Cancel', danger: true,
    });
    w.setConfirm(true);
    b.click();
    await settle();
    assert.equal(b.textContent, 'Checking…');
    assert.equal(off(b), true);
    assert.equal(b.getAttribute('title'), 'Checking…');
    assert.equal(w.dom.doc.activeElement, b, 'the focus stays on it');
    assert.deepEqual(w.log.presses, [NOW], 'the scannedAt the row showed');
    b.click();
    assert.equal(w.log.confirms.length, 2);
    w.w.info = info({ waiting: { count: 12, bytes: 4.2 * MB, after: LATER + 24 * 3600 * 1000 } });
    answer.resolve({ status: 'written', queued: 12, kept: 0, gone: 0, after: LATER + 24 * 3600 * 1000 });
    await settle();
    assert.deepEqual(w.log.toasts, [{ text: '12 files will be deleted after Dec 27, 2026, 14:05.', kind: 'info' }]);
    assert.deepEqual(shown(data), ['Find unused files']);
    assert.equal(unused(data).textContent, INTRO);
    assert.ok(waitingLine(data).textContent.startsWith('Files waiting to be deleted: 12 (4.2 MB).'), 'row 1 grew');
    assert.equal(w.dom.doc.activeElement, filesHeading(data));
  });

  test('another tab\'s look is shown by a change, and the date passed to the store is the one shown', async () => {
    const { w, del } = await open({ info: info({ found: look(NOW - 3 * 24 * 3600 * 1000) }) });
    const answer = deferred();
    w.gate.confirm = () => answer.promise;
    del().click();
    w.w.info = info({ found: look(NOW - 2 * 24 * 3600 * 1000) });
    w.emit('change');
    await settle();
    answer.resolve(true);
    await settle();
    assert.deepEqual(w.log.presses, [NOW - 3 * 24 * 3600 * 1000]);
  });

  test('working: Clear completed is ignored during a look, and Find during a Clear', async () => {
    const { w, data, find } = await open();
    w.w.views = [view({ id: 'a', index: 0 })];
    w.emit('change');
    await settle();
    const looking = deferred();
    w.gate.find = () => looking.promise;
    find().click();
    btn(data, 'Clear completed').click();
    await settle();
    assert.deepEqual(w.log.clears, []);
    looking.resolve({ status: 'noop', count: 0 });
    await settle();
    const clearing = deferred();
    w.store.clearCompleted = (opts) => { w.log.clears.push(opts); return clearing.promise; };
    btn(data, 'Clear completed').click();
    find().click();
    await settle();
    assert.equal(w.log.finds, 1, 'no look while a Clear runs');
    // nor does the press ask its question while the Clear runs
    w.w.info = info({ found: look(NOW - 48 * 3600 * 1000) });
    w.emit('change');
    await settle();
    btn(data, 'Delete unused files').click();
    await settle();
    assert.equal(w.log.confirms.length, 0);
    assert.deepEqual(w.log.presses, []);
    clearing.resolve({ status: 'noop', removed: [], skipped: [] });
    await settle();
    btn(data, 'Delete unused files').click();
    await settle();
    assert.equal(w.log.presses.length, 1, 'the press works once the Clear has ended');
  });

  test('working: Clear completed is ignored while a confirmed press runs', async () => {
    const { w, data, del } = await open({ info: info({ found: look(NOW - 48 * 3600 * 1000) }) });
    w.w.views = [view({ id: 'a', index: 0 })];
    w.emit('change');
    await settle();
    const checking = deferred();
    w.gate.press = () => checking.promise;
    w.setConfirm(true);
    del().click();
    await settle();
    assert.equal(w.log.presses.length, 1, 'the press is held');
    btn(data, 'Clear completed').click();
    await settle();
    assert.deepEqual(w.log.clears, []);
    checking.resolve({ status: 'noop', kept: 0, gone: 0 });
    await settle();
    btn(data, 'Clear completed').click();
    await settle();
    assert.equal(w.log.clears.length, 1, 'Clear completed works once the press has ended');
  });

  test('an older answer that comes late is dropped', async () => {
    const { w, data } = await open();
    const slow = deferred();
    const fast = deferred();
    const answers = [slow, fast];
    w.gate.info = () => answers.shift().promise;
    w.emit('change');
    w.emit('change');
    fast.resolve(info({ waiting: { count: 2, bytes: 0, after: null } }));
    await settle();
    slow.resolve(info({ waiting: { count: 7, bytes: 0, after: null } }));
    await settle();
    assert.equal(waitingLine(data).textContent, 'Files waiting to be deleted: 2 (0 B).');
  });

  test('the store\'s change repaints, Delete backup too; after dispose nothing is asked or drawn', async () => {
    const { w, data } = await open({ backups: { complete: true, backups: [rec()], unreadable: [] } });
    const before = w.log.infos;
    w.emit('change');
    await settle();
    assert.equal(w.log.infos, before + 1);
    btn(data, 'Delete').click(); // the backup's own Delete (the confirm answers yes)
    await settle();
    assert.equal(w.log.infos, before + 2, 'Delete backup asks again');
    const late = deferred();
    w.gate.info = () => late.promise;
    w.emit('change');
    data.dispose();
    assert.equal(w.log.unsubs, w.log.subs);
    late.resolve(info({ waiting: { count: 9, bytes: 0, after: null } }));
    await settle();
    assert.equal(waitingLine(data).textContent, 'Files waiting to be deleted: 0');
  });

  test('an import and a restore ask again after their apply, with no change event of the store', async () => {
    const { w, data } = await open({ backups: { complete: true, backups: [rec()], unreadable: [] } });
    const groupOk = { state: 'ok', sizeOk: true };
    const side = { files: { count: 0, bytes: 0 }, sizeOk: true, groupsOk: {} };
    const counts = { new: 1, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0 };
    const absent = { inFile: false, inBackup: false, ...groupOk };
    w.io.previewImport = async () => ({
      status: 'ok', plan: {}, preview: {
        shape: 'v2', app: '1.7.3', exportedAt: null, markers: 0, invalid: 0, local: { readable: true, count: 0 },
        merge: { counts, ...side }, replace: { count: 1, keptInline: 0, skippedInline: 0, ...side }, groups: { themes: absent, tiles: absent, settings: absent },
      },
    });
    w.io.previewRestore = async () => ({
      status: 'ok', plan: {}, preview: {
        backup: rec(), local: { readable: true }, groups: { themes: absent, tiles: absent, settings: absent },
        tasks: { count: 0, changedSince: 0, comeBack: 0, inline: 0, inlineKept: 0, keptInline: 0, skippedInline: 0, missingFiles: [] },
      },
    });
    w.io.applyImport = async () => ({ status: 'noop' });
    w.io.applyRestore = async () => ({ status: 'noop' });
    w.dialogs.openDialog = (doc, opts) => {
      w.log.dialogs.push(opts);
      return { result: new Promise(() => {}), close() {}, setAction() {}, setBusy() {} };
    };
    const before = w.log.infos;

    btn(data, 'Import').click();
    const input = w.dom.doc.body.byTag('input').find((i) => i.type === 'file');
    input.files = [{ name: 'a.json', size: 2, text: async () => '{}' }];
    input.fire('change');
    await settle();
    assert.equal(w.log.infos, before, 'a preview asks nothing');
    w.log.dialogs.at(-1).onAction('merge');
    await settle();
    assert.equal(w.log.infos, before + 1, 'after the import');

    btn(data, 'Restore').click();
    await settle();
    assert.equal(w.log.infos, before + 1);
    w.log.dialogs.at(-1).onAction('restore');
    await settle();
    assert.equal(w.log.infos, before + 2, 'after the restore');
    data.dispose();
  });

  test('disposed during the question: nothing is pressed; during a look or a press: said, and nothing is drawn or focused', async () => {
    const asked = await open({ info: info({ found: look() }) }, LATER);
    const answer = deferred();
    asked.w.gate.confirm = () => answer.promise;
    asked.del().click();
    asked.data.dispose();
    answer.resolve(true);
    await settle();
    assert.deepEqual(asked.w.log.presses, []);
    mock.timers.reset();

    for (const which of ['find', 'press']) {
      const { w, data, find, del } = await open(which === 'press' ? { info: info({ found: look() }) } : {}, LATER);
      const result = deferred();
      w.gate[which] = () => result.promise;
      (which === 'find' ? find() : del()).click();
      await settle();
      const reads = w.log.infos;
      const row = unused(data).textContent;
      data.dispose();
      result.resolve(which === 'find' ? { status: 'noop', count: 0 } : { status: 'noop', kept: 1, gone: 0 });
      await settle();
      assert.equal(w.log.infos, reads, `${which}: no read after dispose`);
      assert.equal(unused(data).textContent, row, which);
      assert.equal(w.log.toasts.length, 1, `${which}: the outcome is still said`);
      mock.timers.reset();
    }
  });

  test('a rejection of the look or the press is a failure toast, rethrown from a timer, and the buttons work again', async () => {
    const thrown = [];
    const real = globalThis.setTimeout;
    const { w, find, del } = await open();
    globalThis.setTimeout = (fn, ms) => { if (ms === 0) { thrown.push(fn); return 0; } return real(fn, ms); };
    try {
      w.gate.find = () => Promise.reject(new TypeError('boom'));
      const b = find();
      b.click();
      await settle();
      assert.equal(w.log.toasts.at(-1).text, "Nothing was changed: storage didn't respond.");
      assert.throws(() => thrown.at(-1)(), /boom/);
      assert.equal(off(b), false);
      assert.equal(b.textContent, 'Find unused files');

      // the press's rejection goes the same way
      w.w.info = info({ found: look(NOW - 3 * 24 * 3600 * 1000) });
      w.emit('change');
      await settle();
      const before = thrown.length;
      w.gate.press = () => Promise.reject(new TypeError('press boom'));
      const d = del();
      d.click();
      await settle();
      assert.equal(w.log.toasts.at(-1).text, "Nothing was changed: storage didn't respond.");
      assert.equal(thrown.length, before + 1);
      assert.throws(() => thrown.at(-1)(), /press boom/);
      assert.equal(off(d), false);
      assert.equal(d.textContent, 'Delete unused files');
    } finally {
      globalThis.setTimeout = real;
    }
  });
});
