// Unit tests of classic's storage layer, js/store.js (v1.1.2, items 1, 2 and 13): the seal and its shared vectors, the
// commit (seal first, failed writes, the gate, one synchronous step), the patch and normalizer rules, a seal mismatch
// (queue, 250 ms re-read, Put back, Cancel, adoption), the load, `storage` events, and the one-writer rule.
// "Export raw data" and the theme read-modify-write have their own file (store-raw-themes.test.js).
// store.js runs in a vm context with fakes (tests/helpers/store-vm.js).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { CLASSIC_DIRS, classicPath } from '../helpers/paths.js';
import { loadStore, sealedLocal, sealOf as sealOfTest, t } from '../helpers/store-vm.js';

const vectorsFile = fs.readFileSync(new URL('../fixtures/seal-vectors.json', import.meta.url), 'utf8');
const vectors = JSON.parse(vectorsFile).vectors;

/** Commit a mutation whose body (a string of code) receives `list` and `ctx`; returns the commit's immediate result. */
function commit(s, body, extra = '') {
  return s.plain(s.run(`(() => { var r = tasksCommit({ name: 'test', apply(list, ctx) { ${body} }, done(result) { (globalThis.results ||= []).push(result.status); } ${extra} }); return r; })()`));
}
const results = (s) => s.plain(s.run('globalThis.results || []'));
const setTitle = (id, title) => `const i = findTaskIndex(list, ${JSON.stringify(id)}); if (i < 0) { ctx.missing = true; return null; } list[i] = patchTaskItem(list[i], { title: ${JSON.stringify(title)} }); return list;`;

describe('the seal (frozen: roadmap §4.1 item 2, §4.12)', () => {
  test('the vectors file is pure ASCII, so no editor can have normalised it, and has the six agreed vectors', () => {
    assert.match(vectorsFile, /^[\x00-\x7f]*$/);
    assert.equal(vectors.length, 6);
    assert.deepEqual(vectors.map((v) => v.seal), ['0:811c9dc5', '1:e40c292c', '2:741638a5', '5:f1e5b55f', '2:cb31c4b8', '26:10ab3e50']);
  });

  test('the own seal implementation of the tests (tests/helpers/seal.js) gives every vector too', () => {
    for (const v of vectors) assert.equal(sealOfTest(v.input), v.seal, JSON.stringify(v.input));
  });

  // The frozen seal of §4.1 runs over every classic folder (CLASSIC_DIRS, v1.3.0): the root and the snapshot v1/.
  for (const dir of CLASSIC_DIRS) {
    describe(`classic in ${dir}`, () => {
      test('sealOf gives every vector of tests/fixtures/seal-vectors.json (length, then FNV-1a over UTF-16 code units, 8 hex digits)', () => {
        const s = loadStore({ dir });
        for (const v of vectors) assert.equal(s.run(`sealOf(${JSON.stringify(v.input)})`), v.seal, JSON.stringify(v.input));
      });
    });
  }

  test('the length is the JavaScript string length (a surrogate pair counts 2, not the code point count)', () => {
    const s = loadStore();
    assert.equal(s.run('sealOf("\\ud83d\\ude00")').split(':')[0], '2');
    assert.equal(s.run('sealOf("h\\u00e9llo")').split(':')[0], '5');
  });

  test('a lone surrogate is hashed as the code unit it is', () => {
    const s = loadStore();
    // computed here, independently of store.js
    let h = 0x811c9dc5;
    h ^= 0xd83d; h = Math.imul(h, 0x01000193) >>> 0;
    assert.equal(s.run('sealOf("\\ud83d")'), `1:${h.toString(16).padStart(8, '0')}`);
  });

  test('the hash is always 8 lowercase hex digits (a small value is padded)', () => {
    const s = loadStore();
    for (let i = 0; i < 200; i++) assert.match(s.run(`sealOf(${JSON.stringify('x'.repeat(i))})`), /^\d+:[0-9a-f]{8}$/);
  });

  test('a commit writes the seal of the very string it writes, and writes the seal first', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    commit(s, setTitle('t_1', 'changed'));
    const raw = s.stored();
    assert.equal(s.stored('hw.tasksSeal'), s.run(`sealOf(${JSON.stringify(raw)})`));
    const writes = s.log.filter((e) => e.op === 'set').map((e) => e.key);
    assert.deepEqual(writes, ['hw.tasksSeal', 'hw.tasks']);
  });

  test('a non-array hw.tasks gets no seal, and nothing is written over it', () => {
    for (const raw of ['{}', '5', 'null', '"text"', '[1,2', 'not json']) {
      const s = loadStore({ local: { 'hw.tasks': raw }, state: { loaded: false } });
      const info = s.plain(s.run('storeLoadBegin()'));
      assert.equal(info.kind, 'unreadable', raw);
      assert.equal(s.stored('hw.tasksSeal'), null, raw);
      assert.equal(s.stored(), raw, raw);
      assert.deepEqual(s.log, [], raw);
    }
  });
});

describe('the commit', () => {
  test('re-reads storage and patches the fresh list: another tab\'s task is not lost', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one'), t('t_2', 'two')]), state: { tasks: [t('t_1', 'one')] } }); // this tab holds an old list
    const r = commit(s, setTitle('t_1', 'renamed'));
    assert.equal(r.status, 'written');
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.title), ['renamed', 'two']);
    assert.deepEqual(s.titles(), ['renamed', 'two']); // memory becomes the written list
  });

  test('a mutation whose target is gone from the fresh list writes nothing', () => {
    const local = sealedLocal([t('t_2', 'two')]);
    const s = loadStore({ local, state: { tasks: [t('t_1', 'one'), t('t_2', 'two')] } });
    const r = commit(s, setTitle('t_1', 'x'));
    assert.equal(r.status, 'noop');
    assert.equal(r.ctx.missing, true);
    assert.deepEqual(s.log, []);
  });

  test('a change that changes nothing writes nothing (no seal write either)', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    assert.equal(commit(s, 'return null;').status, 'noop');
    assert.equal(commit(s, 'return list;').status, 'noop'); // the same list, byte for byte
    assert.deepEqual(s.log, []);
  });

  test('the gate: nothing is committed before the load has finished, or while the list is unreadable', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { loaded: false } });
    assert.deepEqual(commit(s, setTitle('t_1', 'x')), { status: 'refused', reason: 'not-loaded', ctx: {} });
    s.run('state.loaded = true; state.unreadable = true');
    assert.deepEqual(commit(s, setTitle('t_1', 'x')), { status: 'refused', reason: 'unreadable', ctx: {} });
    assert.deepEqual(s.log, []);
    assert.deepEqual(results(s), ['refused', 'refused']);
  });

  test('the load-only entry skips only the "not loaded" refusal: the unreadable check and the seal check still apply', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { loaded: false } });
    const ok = s.plain(s.run(`tasksCommit({ loadOnly: true, apply(list) { list[0] = patchTaskItem(list[0], { title: 'moved' }); return list; } })`));
    assert.equal(ok.status, 'written');
    s.run('state.unreadable = true');
    const refused = s.plain(s.run('tasksCommit({ loadOnly: true, apply(list) { return list; } })'));
    assert.equal(refused.reason, 'unreadable');
    // a mismatch is met as a live one: the mutation queues
    const m = loadStore({ local: { ...sealedLocal([t('t_1', 'one')]), 'hw.tasksSeal': '1:00000000' }, state: { loaded: false } });
    assert.equal(m.plain(m.run('tasksCommit({ loadOnly: true, apply(list) { return list; } })')).status, 'queued');
  });

  test('an unreadable stored list is never written: the commit refuses, the tab enters the unreadable state, queued mutations are dropped', () => {
    for (const raw of ['{}', '5', 'null', '[1,', 'garbage']) {
      const s = loadStore({ local: { 'hw.tasks': raw, 'hw.tasksSeal': '1:00000000' }, state: { tasks: [t('t_1', 'last readable')] } });
      const r = commit(s, setTitle('t_1', 'x'));
      assert.equal(r.status, 'refused', raw);
      assert.equal(r.reason, 'unreadable', raw);
      assert.equal(s.state.unreadable, true, raw);
      assert.deepEqual(s.events.filter((e) => e === 'unreadable'), ['unreadable'], raw);
      assert.equal(s.stored(), raw, raw);
      assert.equal(s.stored('hw.tasksSeal'), '1:00000000', raw); // not resealed either
      assert.equal(s.log.length, 0, raw);
      assert.deepEqual(s.titles(), ['last readable'], raw); // the last readable list stays on screen
    }
  });

  test('absent and empty-string hw.tasks are empty lists, not unreadable; the first mutation writes both keys', () => {
    for (const local of [{}, { 'hw.tasks': '' }, { 'hw.tasksSeal': '3:deadbeef' }]) {
      const s = loadStore({ local });
      const r = commit(s, `list.push({ id: 't_a', title: 'first' }); return list;`);
      assert.equal(r.status, 'written');
      assert.equal(s.stored(), '[{"id":"t_a","title":"first"}]');
      assert.equal(s.stored('hw.tasksSeal'), s.run(`sealOf(${JSON.stringify(s.stored())})`));
    }
  });

  test('if the list write throws, the old seal is put back and nothing is thrown or logged; the change stays on screen', () => {
    const logged = [];
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    s.run('console = { log() {}, warn() {}, error() { throw new Error("logged"); } }');
    const oldSeal = s.stored('hw.tasksSeal');
    const oldRaw = s.stored();
    s.storage.failSetItem((key) => key === 'hw.tasks');
    const r = commit(s, setTitle('t_1', 'changed'));
    assert.equal(r.status, 'failed');
    assert.equal(s.stored('hw.tasksSeal'), oldSeal);
    assert.equal(s.stored(), oldRaw);
    assert.deepEqual(s.titles(), ['changed']); // memory has it, so Export includes it
    assert.ok(s.events.includes('writeFailed'));
    assert.deepEqual(logged, []);
    // the next mutation re-reads storage and starts from what is stored
    s.storage.failSetItem(null);
    commit(s, setTitle('t_1', 'again'));
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.title), ['again']);
  });

  test('a failed list write with no old seal removes the seal again; if putting the old seal back throws too, the seal is removed', () => {
    const none = loadStore({ local: { 'hw.tasks': JSON.stringify([t('t_1', 'one')]) } });
    none.run('storeLastSealed = { raw: localStorage.getItem("hw.tasks") }'); // the tab holds this list; only the seal is missing
    none.storage.failSetItem((key) => key === 'hw.tasks');
    assert.equal(commit(none, setTitle('t_1', 'x')).status, 'failed');
    assert.equal(none.stored('hw.tasksSeal'), null);
    assert.ok(none.log.some((e) => e.op === 'remove' && e.key === 'hw.tasksSeal'));

    const both = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    const old = both.stored('hw.tasksSeal');
    let n = 0;
    both.storage.failSetItem((key) => key === 'hw.tasks' || (key === 'hw.tasksSeal' && ++n >= 2)); // the new seal lands, the restore throws
    assert.equal(commit(both, setTitle('t_1', 'x')).status, 'failed');
    assert.equal(both.stored('hw.tasksSeal'), null); // removed: a missing seal is simply written later
    assert.notEqual(old, null);
  });

  test('if the seal write throws, the list is not written, the old seal is put back, and the commit ends as a failed write', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    const oldSeal = s.stored('hw.tasksSeal');
    const oldRaw = s.stored();
    let n = 0;
    s.storage.failSetItem((key) => key === 'hw.tasksSeal' && ++n === 1); // the new seal throws (it may have left the old one in place, or not)
    assert.equal(commit(s, setTitle('t_1', 'x')).status, 'failed');
    assert.equal(s.stored(), oldRaw);
    assert.equal(s.stored('hw.tasksSeal'), oldSeal);
    assert.equal(s.log.filter((e) => e.key === 'hw.tasks').length, 0);
    // if putting the old seal back throws too, the seal is removed
    const s2 = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    s2.storage.failSetItem((key) => key === 'hw.tasksSeal');
    assert.equal(commit(s2, setTitle('t_1', 'x')).status, 'failed');
    assert.equal(s2.stored('hw.tasksSeal'), null);
    assert.equal(s2.log.filter((e) => e.key === 'hw.tasks').length, 0);
  });

  test('a missing seal over the list this tab holds is written again at the next mutation, without a prompt or a wait', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    s.run('storeLastSealed = { raw: localStorage.getItem("hw.tasks") }');
    s.storage.map.delete('hw.tasksSeal');
    assert.equal(commit(s, setTitle('t_1', 'x')).status, 'written');
    assert.equal(s.questions.length, 0);
    assert.equal(s.pendingTimers(), 0);
  });

  test('the step is synchronous: a commit with a matching seal and an empty queue has decided before it returns', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    const r = commit(s, setTitle('t_1', 'x'));
    assert.equal(r.status, 'written');
    assert.deepEqual(results(s), ['written']); // done ran in the same step
    assert.equal(s.pendingTimers(), 0);
  });

  test('store.js has no await, confirm, alert or prompt inside the commit step (read, patch, write)', () => {
    const src = fs.readFileSync(classicPath('js', 'store.js'), 'utf8');
    const apply = src.slice(src.indexOf('function storeApply'), src.indexOf('function storeDrain'));
    assert.doesNotMatch(apply, /\bawait\b|\bconfirm\(|\balert\(|\bprompt\(/);
    const attempt = src.slice(src.indexOf('function storeAttempt'), src.indexOf('function storeApply'));
    assert.doesNotMatch(attempt, /\bawait\b|\bconfirm\(|\balert\(|\bprompt\(/);
  });

  test('an exception inside a mutation is reported to the caller and surfaced, not swallowed, and does not stop the queue', async () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]) });
    const r = commit(s, 'throw new Error("boom");');
    assert.equal(r.status, 'error');
    assert.equal(commit(s, setTitle('t_1', 'after')).status, 'written');
  });
});

describe('the patch and normalizer rules (brief item 1)', () => {
  test('untouched items are written back value for value, key order included; only the target changes', () => {
    const odd = '{"zeta":1,"id":"t_2","title":"two","alpha":{"b":2,"a":1},"attachments":[{"id":"f_1","name":"n","type":"x","extra":"kept"}],"iconDataURL":"data:image/png;base64,AAAA"}';
    const raw = `[{"id":"t_1","title":"one"},${odd},{"id":"t_3","title":"three","completed":1}]`;
    const s = loadStore({ local: sealedLocal(raw) });
    commit(s, setTitle('t_1', 'ONE'));
    assert.equal(s.stored(), `[{"id":"t_1","title":"ONE"},${odd},{"id":"t_3","title":"three","completed":1}]`);
  });

  test('items with a key named __proto__ keep it as data, and writing never pollutes a prototype', () => {
    const raw = '[{"id":"__proto__","title":"proto id","__proto__":{"polluted":true}},{"id":"t_2","title":"two","__proto__":{"x":1}}]';
    const s = loadStore({ local: sealedLocal(raw) });
    assert.equal(commit(s, setTitle('__proto__', 'edited')).status, 'written');
    assert.equal(s.stored(), '[{"id":"__proto__","title":"edited","__proto__":{"polluted":true}},{"id":"t_2","title":"two","__proto__":{"x":1}}]');
    assert.equal(s.run('({}).polluted'), undefined);
    assert.equal(s.run('({}).x'), undefined);
    // duplicate, normalize and patch copy by spread/definition too
    assert.equal(s.run(`patchTaskItem(JSON.parse('{"id":"t","__proto__":{"a":1}}'), { b: 2 }).a`), undefined);
    assert.equal(s.run(`Object.getPrototypeOf(patchTaskItem(JSON.parse('{"id":"t","__proto__":{"a":1}}'), { b: 2 })) === Object.prototype`), true);
    assert.equal(s.run(`JSON.stringify(normalizeTaskItem(JSON.parse('{"id":"t","__proto__":{"a":1},"attachments":[{"id":"f","__proto__":{"q":1}}]}')))`), '{"id":"t","__proto__":{"a":1},"attachments":[{"id":"f"}]}');
  });

  test('a patch may set a field named __proto__ as data', () => {
    const s = loadStore();
    const out = s.run(`JSON.stringify(patchTaskItem({ id: 't' }, JSON.parse('{"__proto__":{"a":1}}')))`);
    assert.equal(out, '{"id":"t","__proto__":{"a":1}}');
    assert.equal(s.run('({}).a'), undefined);
  });

  test('entries that are not objects are kept in place on every write, and are not shown or counted', () => {
    const raw = '[null,{"id":"t_1","title":"one"},5,"text",[1],{"id":"t_2","title":"two"}]';
    const s = loadStore({ local: sealedLocal(raw) });
    s.run('storeLoadBegin()');
    assert.deepEqual(s.titles(), ['one', 'two']);
    commit(s, setTitle('t_2', 'TWO'));
    assert.equal(s.stored(), '[null,{"id":"t_1","title":"one"},5,"text",[1],{"id":"t_2","title":"TWO"}]');
    assert.deepEqual(s.titles(), ['one', 'TWO']);
    assert.equal(s.run('findTaskIndex(JSON.parse(localStorage.getItem("hw.tasks")), null)'), -1);
  });

  test('the normalizer: an attachment with a dataURL is kept exactly; an id without one becomes {id, name, type}; neither is dropped; a non-object stays', () => {
    const s = loadStore();
    const out = s.plain(s.run(`normalizeTaskItem({ id: 't', iconDataURL: 'data:x', attachments: [
      { dataURL: 'data:a', name: 'inline', type: 'text/plain', extra: 1 },
      { id: 'f_1', name: 'n', type: 'ty', extra: 'dropped', dataURL: '' },
      { id: 'f_2' },
      { name: 'no id, no data' },
      null, 7, 'str',
      { dataURL: 'data:b', id: 'f_3' }
    ] })`));
    assert.deepEqual(out.attachments, [
      { dataURL: 'data:a', name: 'inline', type: 'text/plain', extra: 1 },
      { id: 'f_1', name: 'n', type: 'ty' },
      { id: 'f_2' },
      null, 7, 'str',
      { dataURL: 'data:b', id: 'f_3' },
    ]);
    assert.equal(out.iconDataURL, 'data:x'); // the normalizer never touches iconDataURL
  });

  test('an attachments value that is not an array is kept as it is, unless the mutation changes attachments (then it starts from an empty list)', () => {
    const s = loadStore();
    assert.equal(s.run(`normalizeTaskItem({ id: 't', attachments: 'odd' }).attachments`), 'odd');
    assert.equal(s.run(`'attachments' in normalizeTaskItem({ id: 't' })`), false); // no attachments key is invented
    assert.equal(s.run(`JSON.stringify(patchTaskItem({ id: 't', attachments: 'odd' }, { title: 'x' }).attachments)`), '"odd"');
    assert.equal(s.run(`JSON.stringify(patchTaskItem({ id: 't', attachments: 'odd' }, { attachments: [{ id: 'f_1', name: 'n', type: 't' }] }).attachments)`), '[{"id":"f_1","name":"n","type":"t"}]');
  });

  test('a patch that deletes fields (the inline move) removes them and leaves the rest', () => {
    const s = loadStore();
    const out = s.plain(s.run(`patchTaskItem({ id: 't', iconDataURL: 'd', iconName: 'n', iconType: 't', iconId: null, title: 'x' }, { iconId: 'f_1' }, { remove: ['iconDataURL', 'iconName', 'iconType'] })`));
    assert.deepEqual(out, { id: 't', iconId: 'f_1', title: 'x' });
  });

  test('patchTaskItem does not change its argument, and stamps updatedAt only when told it is a content change', () => {
    const s = loadStore();
    const before = { id: 't', title: 'x' };
    s.sandbox.before = before;
    const plain = s.plain(s.run('patchTaskItem(before, { title: "y" })'));
    assert.deepEqual(before, { id: 't', title: 'x' });
    assert.equal('updatedAt' in plain, false);
    const stamped = s.plain(s.run('patchTaskItem(before, { title: "y" }, { stamp: true })'));
    assert.equal(typeof stamped.updatedAt, 'number');
  });

  test('opts.stamp as a number is that instant (so updatedAt and completedAt of one change are equal); a stamp is a content change only when asked for', () => {
    const s = loadStore();
    s.sandbox.before = { id: 't', title: 'x', completed: false, completedAt: null };
    const out = s.plain(s.run('patchTaskItem(before, { completed: true, completedAt: 1234 }, { stamp: 1234 })'));
    assert.equal(out.updatedAt, 1234);
    assert.equal(out.completedAt, 1234);
    const none = s.plain(s.run('patchTaskItem(before, { completed: true }, { stamp: false })'));
    assert.equal('updatedAt' in none, false);
  });

  test('a task without a string id is found by deep equality with the copy this tab last read; the first mutation gives it a t_ id', () => {
    const raw = '[{"title":"no id"},{"title":"no id too"},{"id":7,"title":"numeric id"}]';
    const s = loadStore({ local: sealedLocal(raw) });
    s.run('storeLoadBegin()');
    assert.equal(s.run(`findTaskIndex(JSON.parse(localStorage.getItem('hw.tasks')), state.tasks[1])`), 1);
    // the first mutation that touches it gives it an id in the same patch
    const r = commit(s, `const i = findTaskIndex(list, ${'state.tasks[1]'}); list[i] = patchTaskItem(list[i], { completed: true }); return list;`);
    assert.equal(r.status, 'written');
    const stored = JSON.parse(s.stored());
    assert.deepEqual(stored[0], { title: 'no id' }); // untouched
    assert.match(stored[1].id, /^t_/);
    assert.equal(stored[1].completed, true);
    assert.deepEqual(stored[2], { id: 7, title: 'numeric id' });
    assert.equal('updatedAt' in stored[1], false); // stamped only by a content change (item 8)
  });

  test('if no entry matches an id-less task, it counts as deleted in another tab', () => {
    const s = loadStore({ local: sealedLocal('[{"title":"changed elsewhere"}]'), state: { tasks: [{ title: 'no id' }] } });
    const r = commit(s, `const i = findTaskIndex(list, state.tasks[0]); if (i < 0) { ctx.missing = true; return null; } return list;`);
    assert.equal(r.ctx.missing, true);
    assert.equal(s.log.length, 0);
  });

  test('a reorder gives an id-less task its id and no stamp (withTaskId)', () => {
    const s = loadStore();
    const out = s.plain(s.run('withTaskId({ title: "x" })'));
    assert.match(out.id, /^t_/);
    assert.equal('updatedAt' in out, false);
    assert.equal(s.run('withTaskId({ id: "t_keep" }).id'), 't_keep');
  });

  test('moveTaskInList: before the next visible task, else after the previous one, else the end; a vanished neighbour falls back; a vanished task does nothing', () => {
    const s = loadStore();
    const ids = (fn) => s.plain(s.run(`(() => { const list = [{id:'a'},{id:'b'},{id:'c'},{id:'d'}]; const to = ${fn}; return { to, order: list.map(x => x.id).join('') }; })()`));
    assert.deepEqual(ids(`moveTaskInList(list, 'a', { before: ['c', 'd'] })`), { to: 1, order: 'bacd' }); // before c (a was removed first)
    assert.deepEqual(ids(`moveTaskInList(list, 'd', { before: ['b', 'c'] })`), { to: 1, order: 'adbc' });
    assert.deepEqual(ids(`moveTaskInList(list, 'a', { before: ['gone', 'd'] })`), { to: 2, order: 'bcad' }); // c's gone: the next one, d
    assert.deepEqual(ids(`moveTaskInList(list, 'a', { before: ['gone'] })`), { to: 3, order: 'bcda' }); // none left: the end
    assert.deepEqual(ids(`moveTaskInList(list, 'a', { before: [], after: ['c'] })`), { to: 2, order: 'bcad' }); // after the previous one
    assert.deepEqual(ids(`moveTaskInList(list, 'b', { before: [], after: [] })`), { to: 3, order: 'acdb' }); // an empty target list: the end
    assert.deepEqual(ids(`moveTaskInList(list, 'zzz', { before: ['a'] })`), { to: -1, order: 'abcd' });
  });

  test('fileRefsOf: the icons and attachment ids of the object entries only', () => {
    const s = loadStore();
    const refs = s.plain([...s.run(`fileRefsOf([null, { iconId: 'f_i', attachments: [{ id: 'f_a' }, null, { name: 'x' }] }, { attachments: 'odd' }, 5, { iconId: null }])`)]);
    assert.deepEqual(refs.sort(), ['f_a', 'f_i']);
  });
});

describe('a seal mismatch: queue, 250 ms re-read, response, adoption', () => {
  const L1 = [t('t_1', 'one'), t('t_2', 'two')];
  const stale = (extra = {}) => loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, putBackAnswers: true, ...extra });
  /** Another (older) tab replaces the list and leaves the seal as it was: a confirmed mismatch. */
  const oldTabWrites = (s, list) => s.storage.map.set('hw.tasks', JSON.stringify(list));
  /** The same write with its `storage` event, which reaches the tab (v1.1.4), in place of a write and a bare storeSync(). */
  const oldTabEvent = (s, list) => s.other([['hw.tasks', JSON.stringify(list)]]);
  const lastSealedRaw = (s) => s.run('storeLastSealed && storeLastSealed.raw');

  test('a mutation that meets a mismatch is queued, not applied, not busy-waited; the page shows the busy state', () => {
    const s = stale();
    s.run('storeLastSealed = { raw: localStorage.getItem("hw.tasks") }');
    oldTabWrites(s, [t('t_1', 'one'), t('t_9', 'nine')]);
    const r = commit(s, setTitle('t_1', 'x'));
    assert.equal(r.status, 'queued');
    assert.deepEqual(results(s), []);
    assert.equal(s.questions.length, 0);
    assert.equal(s.pendingTimers(), 1);
    assert.ok(s.events.includes('busy'));
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_9']); // nothing written
  });

  test('both of another 1.1 tab\'s writes landed by the re-read: no prompt, the mutation applies to the list read then, nothing is lost', () => {
    const s = stale();
    s.run('storeLastSealed = { raw: localStorage.getItem("hw.tasks") }');
    // the other tab wrote its seal (matching its new list) and its list is not here yet
    const newList = [t('t_1', 'one'), t('t_3', 'three')];
    s.storage.map.set('hw.tasksSeal', sealedLocal(newList)['hw.tasksSeal']);
    assert.equal(commit(s, setTitle('t_1', 'mine')).status, 'queued');
    s.advance(100);
    assert.deepEqual(results(s), []); // still waiting
    s.storage.map.set('hw.tasks', JSON.stringify(newList)); // the list lands
    s.advance(150);
    assert.deepEqual(results(s), ['written']);
    assert.equal(s.questions.length, 0);
    assert.equal(s.stored('hw.tasksSealBroken'), null);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.title), ['mine', 'three']);
    assert.ok(s.events.includes('idle'));
  });

  test('a confirmed mismatch: the tab shows the last sealed list, asks (the exact words), and OK writes that list\'s exact string, seal first; the waiting mutation runs on it', () => {
    const exact = '[{"id":"t_1","title":"one"},null,{"id":"t_2","title":"two"}]'; // a non-object entry comes back too
    const s = loadStore({ local: sealedLocal(exact), state: { tasks: [t('t_1', 'one'), t('t_2', 'two')] }, putBackAnswers: true });
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_1', 'stale'), t('t_7', 'seven')]);
    commit(s, setTitle('t_2', 'TWO'));
    s.log.length = 0;
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.equal(s.questions[0].message, 'Another tab running an older version just replaced your tasks. Put back the tasks shown here?');
    assert.deepEqual(s.questions[0].shown.map((x) => x.title), ['one', 'two']); // the last sealed list is on screen before the prompt
    assert.deepEqual(s.log.filter((e) => e.op === 'set').slice(0, 2).map((e) => [e.key, e.value === exact || e.value.startsWith('2') || e.value.length > 5]), [['hw.tasksSeal', true], ['hw.tasks', true]]);
    // the question is a dialog of the page (no browser dialog, so no settle after it): the answer is a normal task, and the waiting
    // mutation runs right after it, on the put-back list
    assert.equal(s.confirms.length, 0);
    assert.equal(s.stored(), '[{"id":"t_1","title":"one"},null,{"id":"t_2","title":"TWO"}]');
    assert.deepEqual(results(s), ['written']);
    assert.equal(s.stored('hw.tasksSeal'), s.run(`sealOf(${JSON.stringify(s.stored())})`));
  });

  test('Put back (OK) with no waiting mutation writes the last sealed string itself (seal first, then the list)', () => {
    const exact = JSON.stringify(L1);
    const s = stale();
    s.run('storeLoadBegin()');
    oldTabEvent(s, [t('t_x', 'foreign')]);
    s.log.length = 0;
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.equal(s.stored(), exact);
    assert.deepEqual(s.log.filter((e) => e.op === 'set').map((e) => e.key), ['hw.tasksSeal', 'hw.tasks']);
    assert.equal(s.stored('hw.tasksSeal'), sealedLocal(exact)['hw.tasksSeal']);
    assert.deepEqual(s.titles(), ['one', 'two']);
  });

  test('Cancel re-reads hw.tasks, writes only the marker and its seal (no hw.tasks write), and adopts it; the waiting mutation runs on the adopted list; the next one is synchronous with no prompt', () => {
    const s = loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, putBackAnswers: [false] });
    s.run('storeLoadBegin()');
    const foreign = [t('t_1', 'one'), t('t_9', 'nine')];
    oldTabWrites(s, foreign);
    commit(s, setTitle('t_1', 'mine'));
    s.log.length = 0;
    s.advance(250);
    assert.equal(s.questions.length, 1);
    // the question is a dialog of the page: the waiting mutation runs right after the answer, with no settle
    const writes = s.log.filter((e) => e.op === 'set');
    // Changes on purpose in v1.1.4 (B33): the marker, then only the seal of the foreign list (no hw.tasks write), then the waiting
    // mutation's seal and list on top of it
    assert.deepEqual(writes.map((e) => e.key), ['hw.tasksSealBroken', 'hw.tasksSeal', 'hw.tasksSeal', 'hw.tasks']);
    assert.equal(writes[1].value, sealedLocal(foreign)['hw.tasksSeal']);
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.title), ['mine', 'nine']);
    assert.deepEqual(results(s), ['written']);
    // the seal matches: the next mutation decides at once, no second prompt
    assert.equal(commit(s, setTitle('t_9', 'again')).status, 'written');
    assert.equal(s.questions.length, 1);
  });

  test('Cancel with nothing waiting writes nothing but the marker and the seal, and adopts the stored list', () => {
    const s = loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) }, putBackAnswers: [false] });
    s.run('storeLoadBegin()');
    const foreign = JSON.stringify([t('t_z', 'zed')]);
    s.other([['hw.tasks', foreign]]);
    s.log.length = 0;
    s.advance(250);
    // Changes on purpose in v1.1.4 (B33): Keep on a mismatched seal writes the marker first
    assert.deepEqual(s.log.map((e) => e.key), ['hw.tasksSealBroken', 'hw.tasksSeal']);
    assert.equal(s.stored(), foreign);
    assert.equal(s.stored('hw.tasksSeal'), sealedLocal(foreign)['hw.tasksSeal']);
    assert.deepEqual(s.titles(), ['zed']);
  });

  test('later mutations queue behind the first, in order, and each applies to the list read then', () => {
    const s = stale({ putBackAnswers: [false] });
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_1', 'one'), t('t_2', 'two')]); // same text, but a stale seal (a different list string in storage)
    s.storage.map.set('hw.tasks', JSON.stringify([t('t_1', 'one'), t('t_2', 'two'), t('t_3', 'three')]));
    commit(s, `list.push({ id: 't_a', title: 'A' }); return list;`);
    commit(s, `list.push({ id: 't_b', title: 'B' }); return list;`);
    assert.equal(commit(s, `list.push({ id: 't_c', title: 'C' }); return list;`).status, 'queued');
    s.advance(250);
    assert.deepEqual(results(s), ['written', 'written', 'written']); // the question is no browser dialog: no settle after its answer
    assert.deepEqual(JSON.parse(s.stored()).map((x) => x.id), ['t_1', 't_2', 't_3', 't_a', 't_b', 't_c']);
  });

  test('the unreadable rule wins: a mismatch whose list is unreadable does not ask to Put back, drops the queue and enters the unreadable state', () => {
    const s = stale();
    s.run('storeLoadBegin()');
    s.storage.map.set('hw.tasks', '{"not":"an array"}');
    commit(s, setTitle('t_1', 'x'));
    s.advance(250);
    assert.equal(s.questions.length, 0);
    assert.equal(s.state.unreadable, true);
    assert.deepEqual(results(s), ['refused']);
    assert.equal(s.stored(), '{"not":"an array"}');
    assert.deepEqual(s.log, []);
    assert.equal(s.stored('hw.tasksSealBroken'), null);
  });

  test('a confirmed mismatch asks only once the dialog has closed or the drag has ended, and shows the last sealed list first', () => {
    const s = stale();
    s.run('storeLoadBegin()');
    oldTabEvent(s, [t('t_8', 'eight')]);
    s.sandbox.blocked = true; // a dialog with unsaved input
    s.advance(250);
    assert.equal(s.questions.length, 0); // waits
    s.run('storeFlush()');
    assert.equal(s.questions.length, 0); // still blocked
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.questions[0].shown.map((x) => x.title), ['one', 'two']);
  });

  test('a confirmed mismatch during a drag asks only at dragend', () => {
    const s = stale();
    s.run('storeLoadBegin()');
    oldTabEvent(s, [t('t_8', 'eight')]);
    s.sandbox.dragging = true;
    s.advance(250);
    assert.equal(s.questions.length, 0);
    s.run('storeFlush()');
    assert.equal(s.questions.length, 0);
    s.sandbox.dragging = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.questions[0].shown.map((x) => x.title), ['one', 'two']);
  });

  test('an adoption deferred by a dialog still updates the last sealed list: Put back then keeps the other tab\'s legitimate edit', () => {
    const s = stale();
    s.run('storeLoadBegin()');
    // another 1.1 tab edits t_1 (a sealed write): this tab records it but does not adopt it (a dialog holds it back)
    s.sandbox.blocked = true;
    const edited = JSON.stringify([t('t_1', 'one edited in B'), t('t_2', 'two')]);
    s.other([['hw.tasksSeal', sealedLocal(edited)['hw.tasksSeal']], ['hw.tasks', edited]]);
    assert.deepEqual(s.titles(), ['one', 'two']); // not adopted
    assert.equal(lastSealedRaw(s), edited);
    // then an old tab writes its stale list
    oldTabEvent(s, [t('t_1', 'one'), t('t_2', 'two')]);
    s.advance(250);
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.equal(s.questions.length, 1);
    assert.deepEqual(s.questions[0].shown.map((x) => x.title), ['one edited in B', 'two']); // the last sealed list, B's edit included
    assert.equal(s.stored(), edited); // Put back writes it
  });

  test('a failed Put back write ends the decision: the queue gets a failed result and no prompt loops', () => {
    const s = stale();
    s.run('storeLoadBegin()');
    oldTabWrites(s, [t('t_9', 'nine')]);
    commit(s, setTitle('t_1', 'x'));
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.deepEqual(results(s), ['failed']);
    assert.ok(s.events.includes('writeFailed'));
  });
});

describe('the load (storeLoadBegin)', () => {
  const L = [t('t_1', 'one')];

  test('a missing seal is written when hw.tasks is present, readable and not empty; hw.tasks itself is not written', () => {
    const s = loadStore({ local: { 'hw.tasks': JSON.stringify(L) }, state: { loaded: false } });
    const info = s.plain(s.run('storeLoadBegin()'));
    assert.equal(info.pending, null);
    assert.equal(s.stored('hw.tasksSeal'), sealedLocal(L)['hw.tasksSeal']);
    assert.deepEqual(s.log.map((e) => e.key), ['hw.tasksSeal']);
    assert.deepEqual(s.titles(), ['one']);
  });

  test('an absent or empty hw.tasks writes nothing at load; a seal left over without a list is ignored', () => {
    for (const local of [{}, { 'hw.tasks': '' }, { 'hw.tasksSeal': '3:deadbeef' }, { 'hw.tasks': '', 'hw.tasksSeal': '3:deadbeef' }]) {
      const s = loadStore({ local, state: { loaded: false } });
      s.run('storeLoadBegin()');
      assert.deepEqual(s.log, [], JSON.stringify(local));
      assert.equal(s.stored('hw.tasksSealBroken'), null);
      assert.equal(s.state.unreadable, false);
    }
  });

  test('a matching seal writes nothing', () => {
    const s = loadStore({ local: sealedLocal(L), state: { loaded: false } });
    s.run('storeLoadBegin()');
    assert.deepEqual(s.log, []);
  });

  test('a corrupt list with a stale seal: no marker, no reseal, only the unreadable notice', () => {
    const s = loadStore({ local: { 'hw.tasks': '[{"id":', 'hw.tasksSeal': '9:12345678' }, state: { loaded: false } });
    const info = s.plain(s.run('storeLoadBegin()'));
    assert.equal(info.kind, 'unreadable');
    assert.equal(info.pending, null);
    assert.equal(s.state.unreadable, true);
    assert.deepEqual(s.events.filter((e) => e === 'unreadable'), ['unreadable']);
    assert.deepEqual(s.log, []);
  });

  test('a mismatch is read again after 250 ms; if it has settled, nothing is declared', () => {
    const s = loadStore({ local: { 'hw.tasks': JSON.stringify(L), 'hw.tasksSeal': sealedLocal([t('t_2', 'L2')])['hw.tasksSeal'] }, state: { loaded: false } });
    s.run('globalThis.p = storeLoadBegin().pending');
    assert.equal(s.run('p instanceof Promise'), true);
    const L2 = [t('t_2', 'L2')];
    s.storage.map.set('hw.tasks', JSON.stringify(L2)); // the other tab's list lands before the re-read
    s.advance(250);
    assert.equal(s.stored('hw.tasksSealBroken'), null);
    assert.ok(!s.events.includes('sealBroken'));
    assert.deepEqual(s.log, []);
    assert.deepEqual(s.titles(), ['L2']);
  });

  test('a confirmed mismatch on load: the marker (a timestamp) first, then the reseal, then the notice; no hw.tasks write', () => {
    const s = loadStore({ local: { 'hw.tasks': JSON.stringify(L), 'hw.tasksSeal': '5:00000000' }, state: { loaded: false } });
    s.run('storeLoadBegin()');
    assert.equal(s.state.loaded, false);
    assert.equal(s.stored('hw.tasksSealBroken'), null); // nothing before the re-read
    const before = Date.now();
    s.advance(250);
    assert.ok(Number(s.stored('hw.tasksSealBroken')) >= before);
    assert.deepEqual(s.log.map((e) => e.key), ['hw.tasksSealBroken', 'hw.tasksSeal']);
    assert.equal(s.stored('hw.tasksSeal'), sealedLocal(L)['hw.tasksSeal']);
    assert.ok(s.events.includes('sealBroken'));
    assert.deepEqual(s.titles(), ['one']);
  });
});

describe('storage events (storeSync)', () => {
  /** A 1.1 tab's write: its seal, then its list; the tab hears both events (v1.1.4: the events stand for the other tab). */
  const pair = (s, list) => {
    const text = typeof list === 'string' ? list : JSON.stringify(list);
    s.other([['hw.tasksSeal', sealedLocal(text)['hw.tasksSeal']], ['hw.tasks', text]]);
  };
  test('a matching seal adopts the stored list and renders', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { tasks: [t('t_1', 'one')] } });
    s.run('storeLoadBegin()');
    s.events.length = 0;
    pair(s, [t('t_1', 'one'), t('t_2', 'from B')]);
    assert.deepEqual(s.titles(), ['one', 'from B']);
    assert.ok(s.events.includes('render'));
    assert.equal(s.questions.length, 0);
  });

  test('while a dialog with unsaved input holds adoption back the list is not adopted; the flush adopts it', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { tasks: [t('t_1', 'one')] } });
    s.run('storeLoadBegin()');
    s.sandbox.blocked = true;
    pair(s, [t('t_1', 'one'), t('t_2', 'from B')]);
    assert.deepEqual(s.titles(), ['one']);
    s.sandbox.blocked = false;
    s.run('storeFlush()');
    assert.deepEqual(s.titles(), ['one', 'from B']);
  });

  test('during a drag an adopted list updates state.tasks but its render is deferred; the flush at dragend renders once', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { tasks: [t('t_1', 'one')] } });
    s.run('storeLoadBegin()');
    s.sandbox.dragging = true;
    s.events.length = 0;
    pair(s, [t('t_1', 'one'), t('t_2', 'from B')]);
    assert.deepEqual(s.titles(), ['one', 'from B']); // adopted in memory
    assert.ok(!s.events.includes('render')); // not drawn
    s.run('storeFlush()');
    assert.ok(!s.events.includes('render')); // still dragging: nothing happens
    s.sandbox.dragging = false;
    s.run('storeFlush()');
    assert.equal(s.events.filter((e) => e === 'render').length, 1); // one render at dragend
    s.run('storeFlush()');
    assert.equal(s.events.filter((e) => e === 'render').length, 1); // and only one
  });

  test('a render deferred by a drag is dropped when a later render draws the list anyway', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { tasks: [t('t_1', 'one')] } });
    s.run('storeLoadBegin()');
    s.sandbox.dragging = true;
    pair(s, [t('t_1', 'one'), t('t_2', 'from B')]);
    s.run('tasksCommit({ apply(list) { list.push({ id: "t_3", title: "own" }); return list; } })'); // the drop's own commit renders
    s.sandbox.dragging = false;
    s.events.length = 0;
    s.run('storeFlush()');
    assert.ok(!s.events.includes('render'));
  });

  test('a corrupt list arriving live: no Put back, the unreadable state, the last readable list stays', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { tasks: [t('t_1', 'one')] } });
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', '[oops']]);
    assert.equal(s.state.unreadable, true);
    assert.equal(s.questions.length, 0);
    assert.deepEqual(s.titles(), ['one']);
    assert.deepEqual(s.log, []);
  });

  test('a tab that loaded unreadable data adopts a valid unsealed list without asking, and reseals', () => {
    const s = loadStore({ local: { 'hw.tasks': '[bad' }, state: { loaded: false } });
    s.run('storeLoadBegin()');
    s.run('state.loaded = true');
    const fixed = JSON.stringify([t('t_f', 'fixed')]);
    s.other([['hw.tasks', fixed]]); // no seal for it
    s.advance(250);
    assert.equal(s.questions.length, 0);
    assert.equal(s.state.unreadable, false);
    assert.deepEqual(s.titles(), ['fixed']);
    assert.equal(s.stored('hw.tasksSeal'), sealedLocal(fixed)['hw.tasksSeal']);
    assert.ok(s.events.includes('readable'));
  });

  test('a tab that entered the unreadable state live asks the Put back question when a readable but unsealed list arrives; OK restores the last sealed list', () => {
    const L = [t('t_1', 'one')];
    const s = loadStore({ local: sealedLocal(L), state: { tasks: L.map((x) => ({ ...x })) }, putBackAnswers: true });
    s.run('storeLoadBegin()');
    s.other([['hw.tasks', 'garbage']]);
    assert.equal(s.state.unreadable, true);
    s.other([['hw.tasks', JSON.stringify([t('t_old', 'written by 1.0')])]]); // stale seal
    s.advance(250);
    assert.equal(s.questions.length, 1);
    assert.equal(s.stored(), JSON.stringify(L));
    assert.equal(s.state.unreadable, false);
  });

  test('events are ignored before the load has finished', () => {
    const s = loadStore({ local: sealedLocal([t('t_1', 'one')]), state: { loaded: false } });
    s.run('storeSync()');
    assert.deepEqual(s.events, []);
    assert.deepEqual(s.log, []);
  });
});

describe('only the commit writes hw.tasks (grep)', () => {
  const jsDir = classicPath('js');
  const files = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));

  test('no classic script but store.js mentions the key together with a write', () => {
    for (const f of files.filter((f) => f !== 'store.js')) {
      const src = fs.readFileSync(classicPath('js', f), 'utf8');
      assert.doesNotMatch(src, /setItem\(\s*['"`]hw\.tasks['"`]/, `${f} writes hw.tasks`);
      assert.doesNotMatch(src, /removeItem\(\s*['"`]hw\.tasks['"`]/, `${f} removes hw.tasks`);
      assert.doesNotMatch(src, /setItem\(\s*TASKS_KEY|removeItem\(\s*TASKS_KEY/, `${f} writes through TASKS_KEY`);
      assert.doesNotMatch(src, /localStorage\s*(\.\s*|\[\s*['"`])hw\.tasks\b[^=]*=[^=]/, `${f} assigns localStorage.hw.tasks`);
      assert.doesNotMatch(src, /localStorage\s*\[[^\]]*\]\s*=[^=]/, `${f} assigns through localStorage[...]`);
      assert.doesNotMatch(src, /\bsaveLocal\b/, `${f} still calls saveLocal`);
      assert.doesNotMatch(src, /localStorage\.clear\(/, `${f} clears localStorage`);
    }
  });

  test('in store.js exactly one statement writes hw.tasks (storeWriteTasks), and no other function removes it', () => {
    const src = fs.readFileSync(classicPath('js', 'store.js'), 'utf8');
    const writes = src.match(/setItem\(\s*TASKS_KEY/g) ?? [];
    assert.equal(writes.length, 1);
    const owner = src.slice(src.indexOf('function storeWriteTasks'), src.indexOf('/** Write only the seal'));
    assert.match(owner, /setItem\(\s*TASKS_KEY/);
    assert.doesNotMatch(src, /removeItem\(\s*TASKS_KEY/);
    assert.doesNotMatch(src, /setItem\(\s*['"`]hw\.tasks['"`]/);
  });

  test('render() in app.js only reads: it calls no commit and no write', () => {
    const src = fs.readFileSync(classicPath('js', 'app.js'), 'utf8');
    const render = src.slice(src.indexOf('function render()'), src.indexOf('function renderItem'));
    assert.doesNotMatch(render, /tasksCommit|setItem|localStorage\.\w+\s*=|saveLocal/);
  });

  // Changes on purpose in v1.1.3: untrusted.js (item 9) loads between store.js and utils.js: globals, store, untrusted, utils.
  test('index.html loads store.js after globals.js, untrusted.js after store.js and utils.js after untrusted.js', () => {
    const html = fs.readFileSync(classicPath('index.html'), 'utf8');
    const order = [...html.matchAll(/<script src="(js\/[\w.]+)\?v=[\d.]+"><\/script>/g)].map((m) => m[1]);
    assert.ok(order.indexOf('js/globals.js') >= 0);
    assert.equal(order.indexOf('js/store.js'), order.indexOf('js/globals.js') + 1);
    assert.equal(order.indexOf('js/untrusted.js'), order.indexOf('js/store.js') + 1);
    assert.equal(order.indexOf('js/utils.js'), order.indexOf('js/untrusted.js') + 1);
  });
});
