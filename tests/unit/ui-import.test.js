// Unit tests of src/ui/import.js (v1.3.8, items 16 and 18): the file picker, the size bound, the import dialog, the restore dialog, the apply and its Undo, in Node
// over a fake io, exporter, dialogs, toast and save (the seams of v1.3.7's L5) and the small fake document of tests/helpers/fake-ui-dom.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): settings ticked by default; the size check
// after `file.text()`; the in-flight flag of an apply not set (two Merge clicks make two applyImport); no re-preview after a stale plan or after `changed`; a
// re-preview that applies by itself; the Undo toast dropped from a partial result; a hidden-action state lost (Export now shown without a failed backup).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { IMPORT_MAX_BYTES, IMPORT_WORDS, pickAndImport, startRestore } from '../../src/ui/import.js';
import { createFakeUiDom } from '../helpers/fake-ui-dom.js';

// ---------- the previews, in the shapes of io.js ----------

const mergePart = (over = {}) => ({
  counts: { new: 12, updated: 3, conflicts: 2, unchanged: 40, keptNewer: 1, skippedInline: 0, skippedUnprintable: 0 },
  files: { count: 0, bytes: 0 }, sizeOk: true, groupsOk: { themes: true, tiles: true, settings: true }, ...over,
});
const replacePart = (over = {}) => ({
  count: 58, keptInline: 0, skippedInline: 0, files: { count: 0, bytes: 0 }, sizeOk: true, groupsOk: { themes: true, tiles: true, settings: true }, ...over,
});
const groupsPart = (over = {}) => ({
  themes: { inFile: true, state: 'ok', added: 2, copies: 1, unchanged: 0, invalid: 0 },
  tiles: { inFile: true, state: 'ok', colorsAdded: 1, iconsAdded: 0, invalid: 0, kept: [], defaults: [] },
  settings: { inFile: true, state: 'ok', changes: [{ field: 'sort', value: 'title' }], ignored: [], invalid: [] },
  ...over,
});
const importPreview = (over = {}) => ({
  shape: 'v2', app: '1.3.7', exportedAt: '2026-12-19T10:05:00.000Z', markers: 0, invalid: 0,
  merge: mergePart(), replace: replacePart(), local: { readable: true, count: 45 }, groups: groupsPart(), ...over,
});
const restorePreview = (over = {}) => ({
  backup: { id: 'b_daily_1', kind: 'daily', createdAt: new Date(2026, 11, 20, 14, 3).getTime(), app: '1.3.6' },
  tasks: { count: 20, changedSince: 14, comeBack: 1, inline: 0, inlineKept: 0, keptInline: 0, skippedInline: 0, missingFiles: [] },
  local: { readable: true },
  groups: {
    themes: { inBackup: true, malformed: false, state: 'ok', replaced: 1, added: 2, activeTheme: true, sizeOk: true },
    tiles: { inBackup: true, malformed: false, state: 'ok', colorsAdded: 0, iconsAdded: 0, kept: [], defaults: [], sizeOk: true },
    settings: { inBackup: true, malformed: false, state: 'ok', changes: [{ field: 'view', value: 'calendar' }], sizeOk: true },
  },
  ...over,
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

/** A file: `text` is called through the spy. */
function fileOf(name, text, size = text.length) {
  const f = { name, size, texts: 0, text() { f.texts += 1; return typeof text === 'function' ? text() : Promise.resolve(text); } };
  return f;
}

/** The world: fakes with logs, a fake dialog that records and lets the test press an action. */
function world({ previews = [{ status: 'ok', plan: { p: 1 }, preview: importPreview() }], applies = [], undos = [], restorePreviews = [{ status: 'ok', plan: { r: 1 }, preview: restorePreview() }] } = {}) {
  const dom = createFakeUiDom();
  const log = { previews: [], applies: [], restores: [], previewRestores: [], undos: [], toasts: [], exports: 0, done: 0, dialogs: [], saves: [] };
  let p = 0;
  let a = 0;
  let u = 0;
  let rp = 0;
  const io = {
    previewImport(text) {
      log.previews.push(text);
      const r = previews[Math.min(p++, previews.length - 1)];
      return typeof r === 'function' ? r() : Promise.resolve(r);
    },
    applyImport(plan, opts) {
      log.applies.push({ plan, opts });
      const r = applies[Math.min(a++, applies.length - 1)];
      return typeof r === 'function' ? r() : Promise.resolve(r);
    },
    previewRestore(id) {
      log.previewRestores.push(id);
      const r = restorePreviews[Math.min(rp++, restorePreviews.length - 1)];
      return Promise.resolve(r);
    },
    applyRestore(plan, opts) {
      log.restores.push({ plan, opts });
      const r = applies[Math.min(a++, applies.length - 1)];
      return typeof r === 'function' ? r() : Promise.resolve(r);
    },
    undo(record) {
      log.undos.push(record);
      const r = undos[Math.min(u++, undos.length - 1)] ?? { status: 'written' };
      return Promise.resolve(r);
    },
  };
  const exporter = { run() { log.exports += 1; return Promise.resolve(); } };
  const dialogs = {
    openDialog(doc, opts) {
      const d = deferred();
      const states = new Map(opts.actions.map((x) => [x.value, { disabled: x.disabled === true, reason: x.reason ?? '', hidden: x.hidden === true }]));
      const handle = {
        opts, states, closed: null, busy: [], element: doc.createElement('dialog'), body: doc.createElement('div'),
        result: d.promise,
        close(v = 'dismiss') { handle.closed = v; d.resolve(v); },
        setBusy(on) { handle.busy.push(on); },
        setAction(value, change) {
          const st = states.get(value);
          if (st === undefined) throw new TypeError('setAction: value must be the value of an action of this dialog');
          Object.assign(st, change);
        },
        press(value) {
          const st = states.get(value);
          if (st.disabled || st.hidden || handle.busy.at(-1) === true) return undefined;
          const act = opts.actions.find((x) => x.value === value);
          if (act.closes === false) return opts.onAction(value, handle);
          handle.close(value);
          return undefined;
        },
        shown: () => opts.actions.filter((x) => !states.get(x.value).hidden).map((x) => x.value),
        node: (pred) => opts.content[0].find(pred),
        boxes: () => opts.content[0].byTag('input'),
        alert: () => opts.content[0].find((n) => n.getAttribute('role') === 'alert')[0].textContent,
      };
      log.dialogs.push(handle);
      return handle;
    },
    confirmDialog: () => Promise.resolve(true),
  };
  const toast = (doc, opts) => { log.toasts.push(opts); return { close() {} }; };
  const save = (doc, blob, name) => { log.saves.push(name); };
  const opts = { io, exporter, onDone: () => { log.done += 1; }, dialogs, toast, save };
  return { dom, doc: dom.doc, log, opts, io };
}

const written = (over = {}) => ({ status: 'written', mode: 'merge', backupId: 'b_preimport_1', tasks: { status: 'written', counts: { new: 12, updated: 3, conflicts: 2, written: 20 } }, groups: {}, failed: [], undo: { record: 1 }, ...over });

describe('the size bound and the read', () => {
  test('a file over IMPORT_MAX_BYTES is refused before text() is called: an error toast, no preview, no dialog', async () => {
    const w = world();
    const p = pickAndImport(w.doc, w.opts);
    const f = fileOf('big.json', '{}', IMPORT_MAX_BYTES + 1);
    await p.importFile(f);
    assert.equal(f.texts, 0, 'text() never called');
    assert.equal(w.log.previews.length, 0);
    assert.equal(w.log.dialogs.length, 0);
    assert.deepEqual(w.log.toasts, [{ text: 'This file is too large to import (384.0 MB).', kind: 'error' }]);
    assert.equal(p.running(), false);
  });

  test('a file of exactly IMPORT_MAX_BYTES is read', async () => {
    const w = world();
    const f = fileOf('edge.json', '{}', IMPORT_MAX_BYTES);
    await pickAndImport(w.doc, w.opts).importFile(f);
    assert.equal(f.texts, 1);
    assert.equal(w.log.previews.length, 1);
  });

  test('text() rejecting: "This file can\'t be read.", nothing opened, the flag cleared, no rejection', async () => {
    const w = world();
    const p = pickAndImport(w.doc, w.opts);
    await p.importFile(fileOf('x.json', () => Promise.reject(new Error('boom'))));
    assert.deepEqual(w.log.toasts, [{ text: "This file can't be read.", kind: 'error' }]);
    assert.equal(w.log.dialogs.length, 0);
    assert.equal(p.running(), false);
    assert.equal(IMPORT_WORDS.unreadableFile, "This file can't be read.");
  });

  test('previewImport failed: the compare sentence with its cause; refused: the reason sentence; neither opens a dialog', async () => {
    const w = world({ previews: [{ status: 'failed', cause: 'full' }, { status: 'refused', reason: 'mp-theme' }, { status: 'refused', reason: 'zzz-new' }] });
    const p = pickAndImport(w.doc, w.opts);
    await p.importFile(fileOf('a.json', '1'));
    await p.importFile(fileOf('b.json', '2'));
    await p.importFile(fileOf('c.json', '3'));
    assert.deepEqual(w.log.toasts.map((t) => t.text), [
      "Couldn't compare the file with your saved data: storage is full.",
      'This is a theme file. Theme import arrives in version 1.6; until then, use the classic version.',
      "Nothing was changed. Storage didn't respond.",
    ]);
    assert.ok(w.log.toasts.every((t) => t.kind === 'error'));
    assert.equal(w.log.dialogs.length, 0);
    assert.equal(p.running(), false);
  });

  test('a preview that rejects with a TypeError is rethrown from a timer, says a toast and clears the flag; importFile never rejects', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = world({ previews: [() => Promise.reject(new TypeError('previewImport: boom'))] });
    const p = pickAndImport(w.doc, w.opts);
    await p.importFile(fileOf('a.json', '1'));
    assert.equal(p.running(), false);
    assert.equal(w.log.toasts.length, 1);
    assert.throws(() => t.mock.timers.tick(0), /previewImport: boom/);
  });

  test('a bad file or option is a TypeError naming the function', () => {
    const w = world();
    const p = pickAndImport(w.doc, w.opts);
    assert.throws(() => p.importFile(null), /^TypeError: importFile: file must be a File$/);
    assert.throws(() => p.importFile({ name: 'x', size: 'big', text() {} }), /importFile: file/);
    assert.throws(() => pickAndImport(null, w.opts), /pickAndImport: doc/);
    assert.throws(() => pickAndImport(w.doc, { ...w.opts, io: null }), /pickAndImport: io/);
    assert.throws(() => pickAndImport(w.doc, { ...w.opts, exporter: {} }), /pickAndImport: exporter/);
    assert.throws(() => pickAndImport(w.doc, { ...w.opts, toast: 3 }), /pickAndImport: toast/);
    assert.throws(() => startRestore(w.doc, { ...w.opts, id: 'f_x' }), /startRestore: id/);
  });
});

describe('the file input', () => {
  test('open() makes one hidden input with the accept list, clicks it; a pick resets its value and imports the file; dispose removes it', async () => {
    const w = world();
    const p = pickAndImport(w.doc, w.opts);
    assert.equal(w.doc.body.byTag('input').length, 0, 'nothing at construction');
    p.open();
    p.open.call(null);
    const inputs = w.doc.body.byTag('input');
    assert.equal(inputs.length, 1);
    const input = inputs[0];
    assert.equal(input.type, 'file');
    assert.equal(input.getAttribute('accept'), '.json,application/json');
    assert.equal(input.hidden, true);
    assert.equal(input.clicks, 2);
    const f = fileOf('pick.json', '{}');
    input.files = [f];
    input.value = 'C:\\fakepath\\pick.json';
    input.fire('change');
    assert.equal(input.value, '', 'reset after each pick');
    await settle();
    assert.equal(f.texts, 1);
    assert.equal(w.log.dialogs.length, 1);
    p.dispose();
    assert.equal(w.doc.body.byTag('input').length, 0);
  });

  test('a change with no file does nothing; open() is ignored while an import runs', async () => {
    const w = world();
    const p = pickAndImport(w.doc, w.opts);
    p.open();
    const input = w.doc.body.byTag('input')[0];
    input.files = [];
    input.fire('change');
    await settle();
    assert.equal(w.log.dialogs.length, 0);
    const gate = deferred();
    const running = p.importFile(fileOf('slow.json', () => gate.promise));
    assert.equal(p.running(), true);
    p.open();
    assert.equal(input.clicks, 1, 'the chooser was not opened again');
    gate.resolve('{}');
    await running;
    assert.equal(p.running(), true, 'the dialog is open: still running');
    w.log.dialogs[0].press('cancel');
    await settle();
    assert.equal(p.running(), false);
  });
});

describe('the import dialog', () => {
  test('its title, class, actions and the hidden Export now and Close; Cancel has the focus; the boxes: tiles and themes on, settings off', async () => {
    const w = world();
    await pickAndImport(w.doc, w.opts).importFile(fileOf('my-tasks.json', '{}'));
    const d = w.log.dialogs[0];
    assert.equal(d.opts.title, 'Import my-tasks.json');
    assert.equal(d.opts.className, 'mp-import');
    assert.equal(d.opts.initialFocus, 'cancel');
    assert.deepEqual(d.opts.actions.map((x) => [x.value, x.label, x.kind, x.closes, x.hidden]), [
      ['cancel', 'Cancel', undefined, undefined, undefined],
      ['replace', 'Replace', 'danger', false, undefined],
      ['merge', 'Merge', 'primary', false, undefined],
      ['export-now', 'Export now', undefined, false, true],
      ['close', 'Close', undefined, undefined, true],
    ]);
    assert.deepEqual(d.shown(), ['cancel', 'replace', 'merge']);
    const boxes = d.boxes();
    assert.equal(boxes.length, 3);
    assert.deepEqual(boxes.map((b) => b.checked), [true, true, false], 'themes, tiles on; settings off');
    assert.deepEqual(boxes.map((b) => b.disabled), [false, false, false]);
    const lines = d.node((n) => n.className === 'import-lines')[0].children.map((c) => c.textContent);
    assert.equal(lines.length, 3);
    assert.match(lines[1], /^Merge: 12 new/);
  });

  test('the title cuts a hostile file name to 80 code points and strips control characters', async () => {
    const w = world();
    await pickAndImport(w.doc, w.opts).importFile(fileOf(`${'a'.repeat(200)}\u202Eevil.json`, '{}'));
    const title = w.log.dialogs[0].opts.title;
    assert.ok(title.startsWith(`Import ${'a'.repeat(80)}`));
    assert.ok(title.endsWith('…'));
    assert.equal(title.includes('\u202E'), false);
  });

  test('a group not in the file is unticked and disabled with its reason; a malformed one too', async () => {
    const w = world({ previews: [{ status: 'ok', plan: {}, preview: importPreview({ groups: groupsPart({ themes: { inFile: false, state: 'ok' }, tiles: { inFile: true, state: 'malformed' } }) }) }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    assert.deepEqual(d.boxes().map((b) => [b.checked, b.disabled]), [[false, true], [false, true], [false, false]]);
    const details = d.node((n) => n.className === 'import-detail').map((n) => n.textContent);
    assert.equal(details[0], 'not in this file');
    assert.equal(details[1], "your saved tiles can't be read");
    for (const b of d.boxes()) assert.ok(b.getAttribute('aria-describedby'), 'each box is described by its detail');
  });

  test('gates: Merge disabled for an unreadable list; each mode disabled with its reason on sizeOk false; the boxes re-gate', async () => {
    const unreadable = world({ previews: [{ status: 'ok', plan: {}, preview: importPreview({ merge: null, local: { readable: false, count: 0 } }) }] });
    await pickAndImport(unreadable.doc, unreadable.opts).importFile(fileOf('a.json', '{}'));
    const d = unreadable.log.dialogs[0];
    assert.equal(d.states.get('merge').disabled, true);
    assert.match(d.states.get('merge').reason, /can't be read/);
    assert.equal(d.states.get('replace').disabled, false);
    assert.equal(d.press('merge'), undefined, 'a disabled Merge ignores the click');
    assert.equal(unreadable.log.applies.length, 0);

    const big = world({ previews: [{ status: 'ok', plan: {}, preview: importPreview({ merge: mergePart({ sizeOk: false }), replace: replacePart({ sizeOk: false }) }) }] });
    await pickAndImport(big.doc, big.opts).importFile(fileOf('a.json', '{}'));
    const b = big.log.dialogs[0];
    assert.deepEqual([b.states.get('merge').disabled, b.states.get('replace').disabled], [true, true]);

    // a group over its limit disables a mode only while its box is ticked
    const group = world({ previews: [{ status: 'ok', plan: {}, preview: importPreview({ merge: mergePart({ sizeOk: false, groupsOk: { themes: true, tiles: true, settings: false } }) }) }] });
    await pickAndImport(group.doc, group.opts).importFile(fileOf('a.json', '{}'));
    const g = group.log.dialogs[0];
    assert.equal(g.states.get('merge').disabled, false, 'settings is unticked');
    const settingsBox = g.boxes()[2];
    settingsBox.checked = true;
    settingsBox.fire('change');
    assert.equal(g.states.get('merge').disabled, true, 'ticking the group over its limit disables Merge');
    settingsBox.checked = false;
    settingsBox.fire('change');
    assert.equal(g.states.get('merge').disabled, false);
  });

  test('gates at open: a group that is ticked by default and over its limit disables its modes with the reason at once (FX8-2)', async () => {
    const over = { sizeOk: false, groupsOk: { themes: false, tiles: true, settings: true } };
    const w = world({ previews: [{ status: 'ok', plan: {}, preview: importPreview({ merge: mergePart(over), replace: replacePart(over) }) }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    assert.equal(d.boxes()[0].checked, true, 'Themes is ticked by default');
    assert.deepEqual([d.states.get('merge').disabled, d.states.get('replace').disabled], [true, true]);
    assert.match(d.states.get('merge').reason, /\S/);
    assert.match(d.states.get('replace').reason, /\S/);
    d.boxes()[0].checked = false;
    d.boxes()[0].fire('change');
    assert.deepEqual([d.states.get('merge').disabled, d.states.get('replace').disabled], [false, false], 'unticking the group over its limit lifts the gate');
  });
});

describe('the apply', () => {
  test('Merge: applyImport gets the plan and the default boxes (tiles and themes, not settings); written closes the dialog and the toast has Undo', async () => {
    const w = world({ applies: [written()] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(w.log.applies.length, 1);
    assert.deepEqual(w.log.applies[0].opts, { mode: 'merge', tiles: true, themes: true, settings: false });
    assert.deepEqual(w.log.applies[0].plan, { p: 1 });
    assert.equal(d.closed, 'done');
    assert.equal(w.log.done, 1, 'onDone after the apply');
    const t = w.log.toasts.at(-1);
    assert.equal(t.text, 'Imported: 12 new, 3 updated, 2 conflicts.');
    assert.equal(t.kind, 'info');
    assert.equal(t.action.label, 'Undo');
    assert.equal(t.action.undo, true);
    await t.action.run();
    assert.deepEqual(w.log.undos, [{ record: 1 }]);
    assert.deepEqual(w.log.toasts.at(-1), { text: 'Undone.', kind: 'info' });
  });

  test('ticking Settings passes settings: true; unticking Themes passes themes: false', async () => {
    const w = world({ applies: [written()] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    const [themes, , settings] = d.boxes();
    settings.checked = true;
    settings.fire('change');
    themes.checked = false;
    themes.fire('change');
    await d.press('replace');
    assert.deepEqual(w.log.applies[0].opts, { mode: 'replace', tiles: true, themes: false, settings: true });
  });

  test('Replace says Undo discards changes made since', async () => {
    const w = world({ applies: [written({ mode: 'replace', tasks: { status: 'written', counts: { written: 58 } } })] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    await w.log.dialogs[0].press('replace');
    assert.equal(w.log.toasts.at(-1).text, "Replaced your tasks with the file's (58). Undo discards changes made since.");
    assert.equal(w.log.toasts.at(-1).action.label, 'Undo');
  });

  test('two Merge clicks in one tick make one applyImport', async () => {
    const gate = deferred();
    const w = world({ applies: [() => gate.promise] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    const a = d.opts.onAction('merge', d);
    const b = d.opts.onAction('merge', d);
    const c = d.opts.onAction('replace', d);
    assert.equal(w.log.applies.length, 1, 'one applyImport for three clicks');
    assert.deepEqual(d.busy, [true]);
    gate.resolve(written());
    await Promise.all([a, b, c]);
    assert.equal(w.log.applies.length, 1);
  });

  test('noop closes with its toast and no Undo', async () => {
    const w = world({ applies: [{ status: 'noop', mode: 'merge' }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    await w.log.dialogs[0].press('merge');
    assert.equal(w.log.dialogs[0].closed, 'done');
    assert.deepEqual(w.log.toasts.at(-1), { text: 'Nothing to import: your tasks already match this file.', kind: 'info', action: undefined });
  });

  test('partial: the dialog stays with the result text, Export now and Close shown (Cancel and the modes hidden), and the Undo toast shows', async () => {
    const result = { status: 'partial', mode: 'merge', tasks: { status: 'written', counts: {} }, failed: [{ group: 'tiles', cause: 'full' }], groups: {}, undo: { record: 2 } };
    const w = world({ applies: [result] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(d.closed, null, 'the dialog stays open');
    assert.deepEqual(d.shown(), ['export-now', 'close']);
    assert.equal(d.alert(), "Tasks imported; tiles couldn't be saved: storage is full.");
    const t = w.log.toasts.at(-1);
    assert.equal(t.kind, 'error');
    assert.equal(t.action.label, 'Undo');
    assert.equal(d.busy.at(-1), false, 'busy off again');
    await d.press('export-now');
    assert.equal(w.log.exports, 1, 'Export now runs the page\'s exporter');
    d.press('close');
    assert.equal(d.closed, 'close');
  });

  test('failed at the backup stage: the text in the alert, Export now shown, the modes still there, no Undo toast; any other stage: no Export now', async () => {
    const w = world({ applies: [{ status: 'failed', stage: 'backup', cause: 'full' }, { status: 'failed', stage: 'commit', cause: 'unavailable' }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(d.alert(), "Couldn't save a safety backup first (storage is full), so nothing was imported.");
    assert.deepEqual(d.shown(), ['cancel', 'replace', 'merge', 'export-now']);
    assert.equal(w.log.toasts.length, 0);
    assert.equal(d.busy.at(-1), false);
    await d.press('merge');
    assert.equal(d.alert(), "Nothing was imported: storage didn't respond.");
    assert.equal(w.log.done, 2);
  });

  test('a refusal says its sentence in the dialog and leaves it open: malformed, size, read-only', async () => {
    const w = world({ applies: [{ status: 'refused', reason: 'malformed', key: 'mp.tiles' }, { status: 'refused', reason: 'size' }, { status: 'refused', reason: 'read-only', why: 'schema-newer' }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(d.alert(), "Your saved tiles can't be read, so they can't take part. Untick them, or reset them from the notice.");
    await d.press('merge');
    assert.equal(d.alert(), 'This would make your saved data too large for the browser, so nothing was imported.');
    await d.press('merge');
    assert.equal(d.alert(), 'A newer version of the app saved your tasks. Reload this page to update.');
    assert.equal(d.closed, null);
  });

  test('an unknown status is never a success: an error sentence, the dialog stays', async () => {
    const w = world({ applies: [{ status: 'zzz-new' }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(d.alert(), "Nothing was changed. Storage didn't respond.");
    assert.equal(d.closed, null);
    assert.equal(w.log.toasts.length, 0);
  });

  test('a stale plan runs previewImport once more on the same text, redraws, says the numbers are new and does not apply again by itself', async () => {
    const fresh = importPreview({ merge: mergePart({ counts: { new: 5, updated: 0, conflicts: 0, unchanged: 0, keptNewer: 0, skippedInline: 0, skippedUnprintable: 0 } }) });
    const w = world({
      previews: [{ status: 'ok', plan: { p: 1 }, preview: importPreview() }, { status: 'ok', plan: { p: 2 }, preview: fresh }],
      applies: [{ status: 'refused', reason: 'stale-plan' }, written()],
    });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', 'THE TEXT'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.deepEqual(w.log.previews, ['THE TEXT', 'THE TEXT'], 'the same text, once more');
    assert.equal(w.log.applies.length, 1, 'no apply by itself');
    assert.equal(d.alert(), 'Your tasks changed meanwhile; the numbers are new.');
    const lines = d.node((n) => n.className === 'import-lines')[0].children.map((c) => c.textContent);
    assert.match(lines[1], /^Merge: 5 new\./, 'the dialog shows the new numbers');
    assert.equal(d.busy.at(-1), false);
    assert.equal(d.closed, null);
    await d.press('merge');
    assert.equal(w.log.applies.length, 2, 'the next apply is the user\'s click');
    assert.deepEqual(w.log.applies[1].plan, { p: 2 }, 'with the new plan');
    assert.equal(d.closed, 'done');
  });

  test('a changed result re-previews once and adds the backup sentence; the boxes the user changed stay', async () => {
    const w = world({
      previews: [{ status: 'ok', plan: { p: 1 }, preview: importPreview() }, { status: 'ok', plan: { p: 2 }, preview: importPreview() }],
      applies: [{ status: 'refused', reason: 'changed', backupId: 'b_preimport_9' }],
    });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', 'T'));
    const d = w.log.dialogs[0];
    const [, , settings] = d.boxes();
    settings.checked = true;
    settings.fire('change');
    await d.press('merge');
    assert.equal(w.log.previews.length, 2);
    assert.equal(d.alert(), 'Your tasks changed meanwhile; the numbers are new. A safety backup was saved; each try saves one, and only the newest 3 are kept.');
    assert.equal(d.boxes()[2].checked, true, 'the settings box the user ticked is still ticked');
    assert.equal(w.log.applies.length, 1);
  });

  test('a re-preview that fails says its sentence', async () => {
    const w = world({
      previews: [{ status: 'ok', plan: { p: 1 }, preview: importPreview() }, { status: 'failed', cause: 'timeout' }],
      applies: [{ status: 'refused', reason: 'stale-plan' }],
    });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', 'T'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(d.alert(), "Couldn't compare the file with your saved data: storage didn't respond.");
    assert.equal(d.busy.at(-1), false);
  });

  test('an apply that rejects (a wiring TypeError) is rethrown from a timer, shows a sentence and frees the dialog', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const w = world({ applies: [() => Promise.reject(new TypeError('applyImport: boom'))] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    const d = w.log.dialogs[0];
    await d.press('merge');
    assert.equal(d.busy.at(-1), false);
    assert.equal(d.alert(), "Nothing was imported: storage didn't respond.");
    assert.throws(() => t.mock.timers.tick(0), /applyImport: boom/);
  });

  test('Undo of an import: a failing undo says its sentence; kept changes say so', async () => {
    const w = world({ applies: [written()], undos: [{ status: 'written', kept: ['x'] }, { status: 'failed', cause: 'full' }] });
    await pickAndImport(w.doc, w.opts).importFile(fileOf('a.json', '{}'));
    await w.log.dialogs[0].press('merge');
    const run = w.log.toasts.at(-1).action.run;
    await run();
    assert.equal(w.log.toasts.at(-1).text, 'Undone. Changes made elsewhere were kept.');
    await run();
    assert.equal(w.log.toasts.at(-1).text, "Couldn't undo: storage is full.");
    assert.equal(w.log.toasts.at(-1).kind, 'error');
  });
});

describe('the restore dialog', () => {
  test('a refused preview (an unreadable backup) is an error toast and no dialog', async () => {
    const w = world({ restorePreviews: [{ status: 'refused', reason: 'unreadable-backup' }] });
    await startRestore(w.doc, { ...w.opts, id: 'b_daily_1' });
    assert.deepEqual(w.log.toasts, [{ text: "This backup's tasks can't be read. Export it to keep its raw data.", kind: 'error' }]);
    assert.equal(w.log.dialogs.length, 0);
  });

  test('the dialog: title with the label, class, actions, all boxes off; Restore applies with those boxes and closes with the Undo toast', async () => {
    const w = world({ applies: [{ status: 'written', backupId: 'b_prerestore_1', tasks: { status: 'written' }, groups: {}, failed: [], undo: { record: 3 } }] });
    await startRestore(w.doc, { ...w.opts, id: 'b_daily_1' });
    const d = w.log.dialogs[0];
    assert.match(d.opts.title, /^Restore Daily, Dec 20, 2026, 14:03$/);
    assert.equal(d.opts.className, 'mp-restore');
    assert.deepEqual(d.opts.actions.map((x) => x.value), ['cancel', 'restore', 'export-now', 'close']);
    assert.deepEqual(d.boxes().map((b) => b.checked), [false, false, false], '§4.9: all off');
    assert.deepEqual(d.boxes().map((b) => b.disabled), [false, false, false]);
    const lines = d.node((n) => n.className === 'import-lines')[0].children.map((c) => c.textContent);
    assert.deepEqual(lines, ['Daily, Dec 20, 2026, 14:03.', '20 tasks in this copy.', '14 tasks changed since this copy will go back to how they were.']);
    d.boxes()[0].checked = true;
    d.boxes()[0].fire('change');
    await d.press('restore');
    assert.deepEqual(w.log.restores[0].opts, { themes: true, tiles: false, settings: false });
    assert.deepEqual(w.log.restores[0].plan, { r: 1 });
    assert.equal(d.closed, 'done');
    const t = w.log.toasts.at(-1);
    assert.equal(t.text, 'Restored Daily, Dec 20, 2026, 14:03. Undo discards changes made since.');
    assert.equal(t.action.label, 'Undo');
    assert.equal(w.log.done, 1);
  });

  test('a prerestore failure: the sentence and Export now; a `changed` result re-previews with the backup sentence', async () => {
    const w = world({
      applies: [{ status: 'failed', stage: 'backup', cause: 'full' }, { status: 'refused', reason: 'changed', backupId: 'b_prerestore_2' }],
      restorePreviews: [{ status: 'ok', plan: { r: 1 }, preview: restorePreview() }, { status: 'ok', plan: { r: 2 }, preview: restorePreview() }],
    });
    await startRestore(w.doc, { ...w.opts, id: 'b_daily_1' });
    const d = w.log.dialogs[0];
    await d.press('restore');
    assert.equal(d.alert(), "Couldn't save a safety backup first (storage is full), so nothing was restored.");
    assert.ok(d.shown().includes('export-now'));
    await d.press('restore');
    assert.deepEqual(w.log.previewRestores, ['b_daily_1', 'b_daily_1']);
    assert.match(d.alert(), /^Your tasks changed meanwhile; the numbers are new\. A safety backup was saved/);
    assert.equal(w.log.restores.length, 2);
  });

  test('a group not in the backup is disabled "not in this copy"; a size-limited ticked group disables Restore', async () => {
    const preview = restorePreview();
    preview.groups.themes = { inBackup: false, malformed: false, state: 'ok' };
    preview.groups.settings = { ...preview.groups.settings, sizeOk: false };
    const w = world({ restorePreviews: [{ status: 'ok', plan: {}, preview }] });
    await startRestore(w.doc, { ...w.opts, id: 'b_daily_1' });
    const d = w.log.dialogs[0];
    assert.equal(d.boxes()[0].disabled, true);
    assert.equal(d.node((n) => n.className === 'import-detail')[0].textContent, 'not in this copy');
    assert.equal(d.states.get('restore').disabled, false);
    d.boxes()[2].checked = true;
    d.boxes()[2].fire('change');
    assert.equal(d.states.get('restore').disabled, true);
    assert.match(d.states.get('restore').reason, /too large/);
  });
});
