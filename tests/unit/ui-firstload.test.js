// Unit tests of src/ui/firstload.js's preview copy offer (v1.3.8, item 19): Welcome over a fake store, local adapter, preview copy and dialogs (the seams of
// v1.3.7's L5, with the real openDialog over the small fake document of tests/helpers/fake-ui-dom.js). The dialogs' own flow stays in tests/e2e/app/firstload.spec.js.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the copy deleted without the question; the copy's
// status asked in preview mode or without a copy; the offer shown for a copy that is not present; closing Welcome deleting the copy; a held copy shown as deleted;
// the buttons left enabled while one action runs; a failed export saying nothing.

import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { openDialog } from '../../src/ui/dialogs.js';
import { WELCOME_TEXT, runFirstLoad } from '../../src/ui/firstload.js';
import { FakeEl, createFakeUiDom } from '../helpers/fake-ui-dom.js';

const settle = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => {
    d.resolve = resolve;
    d.reject = reject;
  });
  return d;
}

/** Every world made, so that a dialog left open by a test (dialogs.js keeps its stack in module state) is closed before the next one. */
const made = [];
afterEach(async () => {
  for (const t of made.splice(0)) {
    for (const d of t.dom.dialogs()) {
      const go = d.byTag('button').find((b) => b.textContent === 'Get started' || b.textContent === 'Close');
      if (go !== undefined) go.click();
    }
  }
  await settle();
});

const DELETE_AFTER = new Date(2027, 0, 19, 12, 0).getTime();

function world({ copy = 'present', mode = 'real' } = {}) {
  const dom = createFakeUiDom();
  dom.doc.defaultView.Node = FakeEl; // dialogs.js takes a node of the document's own realm as content
  const log = { statuses: 0, removes: 0, exports: 0, saves: [], toasts: [], confirms: [], seen: [], gaps: [] };
  const w = { status: { state: 'present', deleteAfter: DELETE_AFTER }, confirm: true };
  const store = {
    state: () => ({ phase: 'ready', readOnly: null, pendingForeign: null }),
    tasks: () => ({ views: [] }),
    run: async (name, fn) => { log.seen.push(name); return { status: 'written' }; },
  };
  const local = { get: (key) => (key === 'noFirstVisit' ? '1' : null) };
  const previewCopy = copy === null ? null : {
    status: () => { log.statuses += 1; return Promise.resolve(w.status); },
    remove: () => { log.removes += 1; return w.removeGate !== undefined ? w.removeGate.promise : Promise.resolve(w.remove ?? { status: 'deleted' }); },
    exportCopy: () => { log.exports += 1; return Promise.resolve(w.export ?? { status: 'ok', name: 'todo-preview-copy-2026-12-20.json', blob: {}, unreadable: [], skipped: [] }); },
  };
  const dialogs = {
    openDialog: (doc, opts) => { if (opts.className === 'mp-gaps') log.gaps.push(opts); return openDialog(doc, opts); },
    confirmDialog: (doc, opts) => { log.confirms.push(opts); return Promise.resolve(w.confirm); },
  };
  const toast = (doc, opts) => { log.toasts.push(opts); };
  const save = (doc, blob, name) => { log.saves.push(name); };
  const run = () => runFirstLoad(dom.doc, { mode, store, local, version: '1.3.8', previewCopy, dialogs, toast, save });
  const t = { dom, log, w, run };
  made.push(t);
  return t;
}

const welcome = (dom) => dom.dialogs().find((d) => d.className.includes('mp-welcome')) ?? null;
const btn = (root, label) => root.byTag('button').find((b) => b.textContent === label) ?? null;
const offerOf = (dom) => welcome(dom).byClass('welcome-copy')[0] ?? null;

async function opened(opts) {
  const t = world(opts);
  const done = t.run();
  await settle();
  return { ...t, done };
}

async function closeWelcome(t) {
  btn(welcome(t.dom), 'Get started').click();
  return t.done;
}

describe("Welcome's copy offer", () => {
  test('without a copy (null): Welcome is v1.3.3\'s three paragraphs, nothing asked', async () => {
    const t = await opened({ copy: null });
    const dlg = welcome(t.dom);
    assert.equal(dlg.byClass('welcome-copy').length, 0);
    assert.equal(dlg.byClass('dlg-body')[0].children.filter((c) => c.tagName === 'P').length, 3);
    assert.equal(dlg.byClass('dlg-body')[0].text().includes(WELCOME_TEXT.first), true);
    const res = await closeWelcome(t);
    assert.equal(res.shown, 'welcome');
  });

  test('a copy that is none, deleted or unknown offers nothing', async () => {
    for (const status of [{ state: 'none' }, { state: 'deleted' }, { state: 'unknown', cause: 'timeout' }]) {
      const t = world();
      t.w.status = status;
      const done = t.run();
      await settle();
      assert.equal(offerOf(t.dom), null, status.state);
      assert.equal(t.log.statuses, 1);
      btn(welcome(t.dom), 'Get started').click();
      await done;
    }
  });

  test('preview mode never asks the copy (and shows nothing)', async () => {
    const t = world({ mode: 'preview' });
    const res = await t.run();
    assert.equal(res.shown, null);
    assert.equal(t.log.statuses, 0);
  });

  test('a present copy: a fourth paragraph with its date and the buttons Export it and Delete it now; Get started is unchanged', async () => {
    const t = await opened();
    const offer = offerOf(t.dom);
    assert.ok(offer !== null);
    assert.equal(offer.byClass('welcome-copy-text')[0].text(), 'You also have a copy from trying the preview. It may hold tasks you added only there. It is deleted automatically on Jan 19, 2027.');
    assert.deepEqual(offer.byTag('button').map((b) => b.textContent), ['Export it', 'Delete it now']);
    assert.equal(offer.byTag('button').every((b) => b.getAttribute('aria-disabled') === null), true);
    assert.equal(welcome(t.dom).byClass('dlg-body')[0].children.filter((c) => c.tagName === 'P').length, 4);
    assert.equal(t.log.removes, 0);
    const res = await closeWelcome(t);
    assert.deepEqual([res.shown, res.why, res.saved], ['welcome', 'returning', true]);
    assert.equal(t.log.removes, 0, 'closing Welcome deletes nothing');
    assert.equal(t.log.exports, 0);
  });

  test('a copy without a date says "later"', async () => {
    const t = world();
    t.w.status = { state: 'present', deleteAfter: null };
    t.run();
    await settle();
    assert.match(offerOf(t.dom).byClass('welcome-copy-text')[0].text(), /It is deleted automatically later\.$/);
  });

  test('Export it exports the copy, saves the file and says so; a failure says its sentence in the paragraph and keeps the buttons', async () => {
    const t = await opened();
    btn(offerOf(t.dom), 'Export it').click();
    await settle();
    assert.equal(t.log.exports, 1);
    assert.deepEqual(t.log.saves, ['todo-preview-copy-2026-12-20.json']);
    assert.equal(t.log.toasts.at(-1).text, 'Exported todo-preview-copy-2026-12-20.json');
    assert.equal(offerOf(t.dom).byTag('button').length, 2);
    t.w.export = { status: 'failed', cause: 'unavailable' };
    btn(offerOf(t.dom), 'Export it').click();
    await settle();
    assert.equal(t.log.saves.length, 1);
    assert.match(offerOf(t.dom).byClass('welcome-copy-text')[0].text(), /^Couldn't export the preview copy: /);
    assert.equal(offerOf(t.dom).byTag('button').length, 2);
    t.w.export = { status: 'refused', reason: 'gone' };
    btn(offerOf(t.dom), 'Export it').click();
    await settle();
    assert.equal(offerOf(t.dom).byClass('welcome-copy-text')[0].text(), 'The preview copy is gone already.');
  });

  test('an export that left something out opens the gaps dialog', async () => {
    const t = await opened();
    t.w.export = { status: 'ok', name: 'todo-preview-copy-2026-12-20.json', blob: {}, unreadable: ['tiles'], skipped: [] };
    btn(offerOf(t.dom), 'Export it').click();
    await settle();
    assert.equal(t.log.gaps.length, 1);
  });

  test('Delete it now asks the copy question first; Cancel deletes nothing', async () => {
    const t = await opened();
    t.w.confirm = false;
    btn(offerOf(t.dom), 'Delete it now').click();
    await settle();
    assert.equal(t.log.confirms.length, 1);
    assert.equal(t.log.confirms[0].title, 'Delete the preview copy?');
    assert.match(t.log.confirms[0].text, /Tasks you added only there are lost unless you export them first\./);
    assert.equal(t.log.confirms[0].danger, true);
    assert.equal(t.log.removes, 0);
    assert.equal(offerOf(t.dom).byTag('button').length, 2);
  });

  test('Delete it now, confirmed: "Deleting…" while it runs, then "The preview copy is deleted." and no buttons; the buttons are busy meanwhile', async () => {
    const t = await opened();
    t.w.removeGate = deferred();
    btn(offerOf(t.dom), 'Delete it now').click();
    await settle();
    assert.equal(t.log.removes, 1);
    const offer = offerOf(t.dom);
    assert.equal(offer.byClass('welcome-copy-text')[0].text(), 'Deleting…');
    assert.equal(offer.byTag('button').every((b) => b.getAttribute('aria-disabled') === 'true'), true);
    btn(offer, 'Export it').click();
    btn(offer, 'Delete it now').click();
    await settle();
    assert.equal(t.log.exports, 0, 'a click while it runs is ignored');
    assert.equal(t.log.confirms.length, 1);
    t.w.removeGate.resolve({ status: 'deleted' });
    await settle();
    assert.equal(offerOf(t.dom).byClass('welcome-copy-text')[0].text(), 'The preview copy is deleted.');
    assert.equal(offerOf(t.dom).byTag('button').length, 0);
    assert.equal(t.dom.doc.activeElement, offerOf(t.dom));
    const res = await closeWelcome(t);
    assert.equal(res.saved, true);
  });

  test('a held copy says so and stays; a failure says its sentence; the buttons come back', async () => {
    const t = await opened();
    t.w.remove = { status: 'refused', reason: 'held' };
    btn(offerOf(t.dom), 'Delete it now').click();
    await settle();
    assert.equal(offerOf(t.dom).byClass('welcome-copy-text')[0].text(), 'Close the preview tab first: it is open in another tab.');
    assert.equal(offerOf(t.dom).byTag('button').length, 2);
    assert.equal(offerOf(t.dom).byTag('button').every((b) => b.getAttribute('aria-disabled') === null), true);
    t.w.remove = { status: 'failed', cause: 'timeout' };
    btn(offerOf(t.dom), 'Delete it now').click();
    await settle();
    assert.match(offerOf(t.dom).byClass('welcome-copy-text')[0].text(), /^The preview copy couldn't be deleted: /);
  });

  test('a wrong previewCopy is a TypeError out of a timer and the run ends with why error', async () => {
    const t = world();
    const seen = [];
    const original = globalThis.setTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => original(() => { try { fn(...rest); } catch (e) { seen.push(e.message); } }, ms);
    let res;
    try {
      res = await runFirstLoad(t.dom.doc, { mode: 'real', store: { run() {}, state: () => ({}), tasks: () => ({ views: [] }) }, local: { get: () => null }, version: '1.3.8', previewCopy: {} });
      await new Promise((resolve) => original(resolve, 10));
    } finally {
      globalThis.setTimeout = original;
    }
    assert.equal(res.why, 'error');
    assert.deepEqual(seen, ['runFirstLoad: previewCopy must be a preview copy or null']);
  });
});
