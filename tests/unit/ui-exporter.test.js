// Unit tests of src/ui/exporter.js (v1.3.8, item 9): the one single-flight export of the page, over a fake io, store, dialogs, toast and save (the seams
// of v1.3.7's L5), in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the running flag set after the first await
// (two run() in one tick make two exports); the flag cleared before the files question (a second export starts under the question); the files question's
// retry without `withoutFiles: true`; the gaps dialog never opened; the toast without " (without attachments)"; the rejection swallowed.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { KEYS } from '../../src/core/schema.js';
import { DATA_WORDS, FILES_QUESTION } from '../../src/ui/data-model.js';
import { createExporter } from '../../src/ui/exporter.js';

const DOC = { createElement() {}, defaultView: {} };
const blob = () => new Blob(['{}'], { type: 'application/json' });
const ok = (over = {}) => ({ status: 'ok', name: 'todo-list-2026-12-19.json', blob: blob(), unreadable: [], withoutFiles: false, skipped: [], ...over });

/** A deferred promise. */
function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

/** A world: `answers` is the list of results `exportData` gives in turn (a function or a value; a deferred's promise waits). */
function world({ answers = [ok()], settings = { raw: null, state: 'absent' }, confirmAnswer = true } = {}) {
  const log = { exports: [], saves: [], toasts: [], dialogs: [], confirms: [] };
  let n = 0;
  const io = {
    exportData(arg) {
      log.exports.push(arg);
      const a = answers[Math.min(n++, answers.length - 1)];
      return typeof a === 'function' ? a() : Promise.resolve(a);
    },
  };
  const store = { group: (key) => { assert.equal(key, KEYS.settings); return settings; } };
  const confirmDeferred = typeof confirmAnswer === 'object' ? confirmAnswer : null;
  const dialogs = {
    openDialog(doc, opts) {
      log.dialogs.push(opts);
      return { close() {} };
    },
    confirmDialog(doc, opts) {
      log.confirms.push(opts);
      return confirmDeferred === null ? Promise.resolve(confirmAnswer) : confirmDeferred.promise;
    },
  };
  const toast = (doc, opts) => { log.toasts.push(opts); return { close() {} }; };
  const save = (doc, b, name) => { log.saves.push({ blob: b, name }); };
  const exporter = createExporter(DOC, { io, store, dialogs, toast, save });
  return { exporter, log };
}

/** Let the microtask queue settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('single flight (O3)', () => {
  test('two run() in one tick make one exportData, and the flag is set before the first await', async () => {
    const gate = deferred();
    const { exporter, log } = world({ answers: [() => gate.promise] });
    const seen = [];
    exporter.onChange((running) => seen.push(running));
    assert.equal(exporter.running(), false);
    const a = exporter.run();
    assert.equal(exporter.running(), true, 'set in the first synchronous step');
    assert.deepEqual(seen, [true], 'onChange fired synchronously');
    const b = exporter.run();
    const c = exporter.run();
    assert.equal(log.exports.length, 1, 'one exportData for three calls');
    gate.resolve(ok());
    await Promise.all([a, b, c]);
    assert.equal(log.exports.length, 1);
    assert.equal(log.saves.length, 1, 'one download');
    assert.equal(exporter.running(), false);
    assert.deepEqual(seen, [true, false]);
  });

  test('exportData is called with no argument (the setting decides the attachments)', async () => {
    const { exporter, log } = world();
    await exporter.run();
    assert.deepEqual(log.exports, [undefined]);
  });

  test('after one run ends, the next starts a new export', async () => {
    const { exporter, log } = world({ answers: [ok(), ok({ name: 'todo-list-2026-12-20.json' })] });
    await exporter.run();
    await exporter.run();
    assert.equal(log.exports.length, 2);
    assert.deepEqual(log.saves.map((s) => s.name), ['todo-list-2026-12-19.json', 'todo-list-2026-12-20.json']);
  });

  test('the flag is cleared on every exit: ok, refused, failed, not-loaded, an unknown result, a rejection and Cancel at the question', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const cases = [
      [ok()],
      [{ status: 'refused', reason: 'unreadable' }],
      [{ status: 'refused', reason: 'not-loaded' }],
      [{ status: 'refused', reason: 'closed' }],
      [{ status: 'failed', cause: 'unavailable' }],
      [{ status: 'zzz-new' }],
      [() => Promise.reject(new TypeError('exportData: boom'))],
    ];
    for (const answers of cases) {
      const { exporter } = world({ answers });
      const seen = [];
      exporter.onChange((r) => seen.push(r));
      await exporter.run();
      assert.equal(exporter.running(), false, JSON.stringify(answers[0]));
      assert.deepEqual(seen, [true, false]);
      try {
        t.mock.timers.tick(0); // the rethrown rejection, if any
      } catch {
        // (asserted in its own test)
      }
    }
    const { exporter } = world({ answers: [{ status: 'refused', reason: 'files' }], confirmAnswer: false });
    await exporter.run();
    assert.equal(exporter.running(), false, 'Cancel at the question');
  });
});

describe('the result handling', () => {
  test('ok: the file is saved under its name and the toast says Exported <name>', async () => {
    const { exporter, log } = world();
    await exporter.run();
    assert.equal(log.saves.length, 1);
    assert.equal(log.saves[0].name, 'todo-list-2026-12-19.json');
    assert.ok(log.saves[0].blob instanceof Blob);
    assert.deepEqual(log.toasts, [{ text: 'Exported todo-list-2026-12-19.json', kind: 'info' }]);
    assert.equal(log.dialogs.length, 0, 'no gaps dialog');
  });

  test('the toast says (without attachments) when the setting is off or the files were left out', async () => {
    const off = world({ settings: { raw: '{"includeAttachments":false}', state: 'ok' } });
    await off.exporter.run();
    assert.equal(off.log.toasts[0].text, 'Exported todo-list-2026-12-19.json (without attachments)');
    const without = world({ answers: [ok({ withoutFiles: true })] });
    await without.exporter.run();
    assert.equal(without.log.toasts[0].text, 'Exported todo-list-2026-12-19.json (without attachments)');
    const malformed = world({ settings: { raw: '{', state: 'malformed' } });
    await malformed.exporter.run();
    assert.equal(malformed.log.toasts[0].text, 'Exported todo-list-2026-12-19.json');
    const broken = createExporter(DOC, {
      io: { exportData: async () => ok() }, store: { group: () => { throw new Error('x'); } }, dialogs: { openDialog() {}, confirmDialog() {} }, toast: () => {}, save: () => {},
    });
    await broken.run();
    assert.equal(broken.running(), false, 'a settings read that throws does not break the export');
  });

  test('the gaps dialog: unreadable files and skipped groups, not awaited, none when nothing was left out', async () => {
    const { exporter, log } = world({ answers: [ok({ unreadable: ['a.png'], skipped: [KEYS.tiles] })] });
    await exporter.run();
    assert.equal(log.dialogs.length, 1);
    assert.equal(log.dialogs[0].title, 'Exported, with gaps');
    assert.deepEqual(log.dialogs[0].content, [
      "These files couldn't be read, so the export leaves them out: a.png.",
      "Your saved tiles can't be read, so the export leaves them out. Use Export raw data in the notice to keep them.",
    ]);
    assert.equal(log.saves.length, 1, 'the download is made before the dialog');
    const only = world({ answers: [ok({ skipped: [KEYS.themes] })] });
    await only.exporter.run();
    assert.equal(only.log.dialogs[0].content.length, 1);
    const none = world({ answers: [ok({ unreadable: [], skipped: [] })] });
    await none.exporter.run();
    assert.equal(none.log.dialogs.length, 0);
  });

  test('refused unreadable: the error toast, no download', async () => {
    const { exporter, log } = world({ answers: [{ status: 'refused', reason: 'unreadable' }] });
    await exporter.run();
    assert.deepEqual(log.toasts, [{ text: DATA_WORDS.exportUnreadable, kind: 'error' }]);
    assert.equal(log.saves.length, 0);
  });

  test('not-loaded and closed say nothing', async () => {
    for (const reason of ['not-loaded', 'closed']) {
      const { exporter, log } = world({ answers: [{ status: 'refused', reason }] });
      await exporter.run();
      assert.deepEqual([log.toasts.length, log.saves.length, log.dialogs.length], [0, 0, 0], reason);
    }
  });

  test('failed: Export failed with the cause; an unknown result is an error sentence, never a success', async () => {
    const f = world({ answers: [{ status: 'failed', cause: 'full' }] });
    await f.exporter.run();
    assert.deepEqual(f.log.toasts, [{ text: 'Export failed: storage is full.', kind: 'error' }]);
    const u = world({ answers: [{ status: 'zzz-new', reason: 'zzz' }] });
    await u.exporter.run();
    assert.equal(u.log.toasts.length, 1);
    assert.equal(u.log.toasts[0].kind, 'error');
    assert.match(u.log.toasts[0].text, /^Nothing was changed\./);
    assert.equal(u.log.saves.length, 0);
    const r = world({ answers: [{ status: 'refused', reason: 'read-only', why: 'unreadable' }] });
    await r.exporter.run();
    assert.equal(r.log.toasts[0].kind, 'error');
  });

  test('a rejection says Export failed, is rethrown from a timer, and never rejects run()', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { exporter, log } = world({ answers: [() => Promise.reject(new TypeError('exportData: options must be an object'))] });
    await exporter.run();
    assert.equal(exporter.running(), false);
    assert.deepEqual(log.toasts, [{ text: "Export failed: storage didn't respond.", kind: 'error' }]);
    assert.throws(() => t.mock.timers.tick(0), /^TypeError: exportData: options must be an object$/);
  });

  test('a save that throws is an export failure too', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const seen = [];
    const e2 = createExporter(DOC, {
      io: { exportData: async () => ok() }, store: { group: () => ({ raw: null, state: 'absent' }) }, dialogs: { openDialog() {}, confirmDialog() {} },
      toast: (doc, o) => { seen.push(o); }, save: () => { throw new TypeError('saveFile: bad'); },
    });
    await e2.run();
    assert.equal(e2.running(), false);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].kind, 'error');
    assert.throws(() => t.mock.timers.tick(0), /^TypeError: saveFile: bad$/);
  });
});

describe('the files question', () => {
  test('it is the brief\'s question, and the flag stays set while it is open (no second export starts under it)', async () => {
    const answer = deferred();
    const { exporter, log } = world({ answers: [{ status: 'refused', reason: 'files', cause: 'unavailable' }], confirmAnswer: answer });
    const p = exporter.run();
    await settle();
    assert.equal(log.confirms.length, 1);
    assert.deepEqual(log.confirms[0], { ...FILES_QUESTION });
    assert.equal(exporter.running(), true, 'still running under the question');
    exporter.run(); // (not awaited: without the flag it would ask the question again and wait)
    await settle();
    assert.equal(log.exports.length, 1, 'a second run() under the question starts nothing');
    answer.resolve(false);
    await p;
    assert.equal(exporter.running(), false);
  });

  test('Cancel: no second export, no download, no toast', async () => {
    const { exporter, log } = world({ answers: [{ status: 'refused', reason: 'files' }], confirmAnswer: false });
    await exporter.run();
    assert.equal(log.exports.length, 1);
    assert.deepEqual([log.saves.length, log.toasts.length], [0, 0]);
  });

  test('Export without files: the retry passes withoutFiles: true and the result is handled like the first (toast, gaps)', async () => {
    const { exporter, log } = world({
      answers: [{ status: 'refused', reason: 'files' }, ok({ withoutFiles: true, unreadable: [], skipped: [KEYS.settings] })], confirmAnswer: true,
    });
    await exporter.run();
    assert.deepEqual(log.exports, [undefined, { withoutFiles: true }]);
    assert.equal(log.saves.length, 1);
    assert.equal(log.toasts[0].text, 'Exported todo-list-2026-12-19.json (without attachments)');
    assert.equal(log.dialogs.length, 1);
    assert.equal(exporter.running(), false);
  });

  test('a second refusal after the retry is an error toast, not a second question', async () => {
    const { exporter, log } = world({ answers: [{ status: 'refused', reason: 'files' }, { status: 'refused', reason: 'files' }], confirmAnswer: true });
    await exporter.run();
    assert.equal(log.confirms.length, 1);
    assert.equal(log.toasts.length, 1);
    assert.equal(log.toasts[0].kind, 'error');
    assert.equal(log.saves.length, 0);
    assert.equal(exporter.running(), false);
  });
});

describe('onChange and the arguments', () => {
  test('onChange gives the running flag, returns an unsubscribe, and a throwing listener is rethrown later and breaks nothing', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { exporter } = world();
    const seen = [];
    const off = exporter.onChange((r) => seen.push(r));
    exporter.onChange(() => { throw new Error('listener boom'); });
    await exporter.run();
    assert.deepEqual(seen, [true, false]);
    off();
    await exporter.run();
    assert.deepEqual(seen, [true, false], 'unsubscribed');
    assert.throws(() => t.mock.timers.tick(0), /listener boom/);
    assert.throws(() => exporter.onChange('x'), /^TypeError: onChange: fn must be a function$/);
  });

  test('bad arguments are TypeErrors naming createExporter', () => {
    const good = { io: { exportData() {} }, store: { group() {} } };
    assert.throws(() => createExporter(null, good), /^TypeError: createExporter: doc must be a document$/);
    assert.throws(() => createExporter(DOC, null), /^TypeError: createExporter: options must be an object$/);
    assert.throws(() => createExporter(DOC, { ...good, io: {} }), /^TypeError: createExporter: io must have exportData$/);
    assert.throws(() => createExporter(DOC, { ...good, store: {} }), /^TypeError: createExporter: store must have group$/);
    assert.throws(() => createExporter(DOC, { ...good, dialogs: { openDialog() {} } }), /^TypeError: createExporter: dialogs must have/);
    assert.throws(() => createExporter(DOC, { ...good, toast: 'x' }), /^TypeError: createExporter: toast must be a function$/);
    assert.throws(() => createExporter(DOC, { ...good, save: 'x' }), /^TypeError: createExporter: save must be a function$/);
    assert.equal(Object.isFrozen(createExporter(DOC, good)), true);
  });
});
