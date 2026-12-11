// Unit tests of what v1.1.3's import, move and read-only gates introduce in js/store.js (brief items 4 to 8, and item 12's
// share of them): revertOnFail and readRaw in storeApply, storeAdoptFailedRead, the guard around `done` in storeFinish,
// dataURLToBlob's new decoding, the import's file scan (importFileInfo), holdsInlineData and the words for the causes.
// store.js runs in a vm context with fakes and a manual clock (tests/helpers/store-vm.js). The page code that uses them (the
// import handler, the move, the gates, Export) is covered by the e2e specs.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadStore, sealedLocal, t } from '../helpers/store-vm.js';

const call = (s, expr) => s.plain(s.run(expr));

/** Commit a mutation that retitles t_1 (and leaves a trace of the change in `list` itself, which apply may change in place). */
function retitle(s, extra = '') {
  return s.plain(s.run(`(() => {
    return tasksCommit({
      name: 'test', ${extra}
      apply(list, ctx) { const i = findTaskIndex(list, 't_1'); list[i] = patchTaskItem(list[i], { title: 'changed' }); return list; },
      done(result) { (globalThis.results ||= []).push(result); },
    });
  })()`));
}
const results = (s) => call(s, 'globalThis.results || []');

describe('revertOnFail (item 4: the import and the move)', () => {
  const L = [t('t_1', 'one'), t('t_2', 'two')];
  const load = (extra = {}) => loadStore({ local: sealedLocal(L), state: { tasks: L.map((x) => ({ ...x })) }, ...extra });

  test('a failed hw.tasks write of a spec with revertOnFail changes nothing on screen: no state.tasks, no render, no storage-full hook', () => {
    const s = load();
    s.run('storeLoadBegin()');
    s.events.length = 0;
    s.storage.failSetItem((key) => key === 'hw.tasks');
    const r = retitle(s, 'revertOnFail: true,');
    assert.equal(r.status, 'failed');
    assert.deepEqual(s.titles(), ['one', 'two']); // state.tasks is as it was
    assert.deepEqual(s.events.filter((e) => e === 'render' || e === 'writeFailed'), []);
  });

  test('the result carries readRaw (the string the commit read) and that it was a list; storage holds exactly that string with the old seal', () => {
    const s = load();
    s.run('storeLoadBegin()');
    const before = s.stored('hw.tasks');
    const sealBefore = s.stored('hw.tasksSeal');
    s.storage.failSetItem((key) => key === 'hw.tasks');
    retitle(s, 'revertOnFail: true,');
    const [res] = results(s);
    assert.equal(res.status, 'failed');
    assert.equal(res.readRaw, before);
    assert.equal(res.readWasList, true);
    assert.equal(s.stored('hw.tasks'), before);
    assert.equal(s.stored('hw.tasksSeal'), sealBefore); // the seal write was undone (the old seal is back)
  });

  test('when putting the old seal back fails too, the seal is gone and the tab still accepts storage as its own list (the "missing" rule)', () => {
    const s = load();
    s.run('storeLoadBegin()');
    const before = s.stored('hw.tasks');
    // the first seal write succeeds, then every write fails: the new seal is written, the list write fails, and the old seal can't be put back
    let n = 0;
    s.storage.failSetItem((key) => { if (key === 'hw.tasks') return true; if (key === 'hw.tasksSeal') { n += 1; return n > 1; } return false; });
    retitle(s, 'revertOnFail: true,');
    const [res] = results(s);
    assert.equal(res.status, 'failed');
    assert.equal(res.readRaw, before);
    assert.equal(s.stored('hw.tasksSeal'), null); // removed: storeWriteTasks removes the key when it can't put the old one back
    s.run('storeAdoptFailedRead(' + JSON.stringify(res) + ')');
    s.storage.failSetItem(null);
    // the next commit runs at once (no mismatch: a missing seal with storeLastSealed equal to the stored string is accepted)
    const next = s.plain(s.run(`tasksCommit({ apply(list) { return list.concat([{ id: 't_9', title: 'n' }]); } })`));
    assert.equal(next.status, 'written');
  });

  test('a spec without revertOnFail keeps the change on screen after a failed write (B20), as in v1.1.2', () => {
    const s = load();
    s.run('storeLoadBegin()');
    s.events.length = 0;
    s.storage.failSetItem((key) => key === 'hw.tasks');
    const r = retitle(s);
    assert.equal(r.status, 'failed');
    assert.deepEqual(s.titles(), ['changed', 'two']);
    assert.ok(s.events.includes('render') && s.events.includes('writeFailed'));
    assert.equal(results(s)[0].readRaw, undefined);
  });

  test('hw.tasks absent: readRaw is null and readWasList false, and the adopted list is [] with storeLastSealed [] ', () => {
    const s = loadStore({ local: {}, state: { tasks: [] } });
    s.run('storeLoadBegin()');
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.plain(s.run(`tasksCommit({ revertOnFail: true, apply(list) { return list.concat([{ id: 't_n', title: 'new' }]); }, done(result) { globalThis.res = result; } })`));
    const res = call(s, 'globalThis.res');
    assert.equal(res.status, 'failed');
    assert.equal(res.readRaw, null);
    assert.equal(res.readWasList, false);
    s.events.length = 0;
    assert.equal(s.run(`storeAdoptFailedRead(globalThis.res)`), true);
    assert.equal(call(s, 'storeLastSealed').raw, '[]');
    assert.deepEqual(s.titles(), []);
    assert.deepEqual(s.events.filter((e) => e === 'render'), ['render']);
  });

  test("storeAdoptFailedRead adopts the string that was read: state.tasks comes from a fresh parse (apply may have changed its list in place) and is drawn", () => {
    const s = load();
    s.run('storeLoadBegin()');
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.run(`tasksCommit({ revertOnFail: true, apply(list) { list[0].title = 'edited in place'; list.push({ id: 't_x', title: 'x' }); return list; }, done(result) { globalThis.res = result; } })`);
    s.events.length = 0;
    assert.equal(s.run('storeAdoptFailedRead(globalThis.res)'), true);
    assert.deepEqual(s.titles(), ['one', 'two']); // what storage holds, never what apply made
    assert.equal(call(s, 'storeLastSealed').raw, JSON.stringify(L));
    assert.deepEqual(s.events.filter((e) => e === 'render'), ['render']);
  });

  test('storeAdoptFailedRead does nothing for a failure with no readRaw (Put back finishes the specs it queued like that) or for another status', () => {
    const s = load();
    s.run('storeLoadBegin()');
    s.events.length = 0;
    assert.equal(s.run(`storeAdoptFailedRead({ status: 'failed', ctx: {} })`), false);
    assert.equal(s.run(`storeAdoptFailedRead({ status: 'written', ctx: {}, readRaw: '[]' })`), false);
    assert.equal(s.run(`storeAdoptFailedRead(undefined)`), false);
    assert.deepEqual(s.events.filter((e) => e === 'render'), []);
  });
});

describe('storeFinish guards `done` (item 4: no done may throw)', () => {
  const L = [t('t_1', 'one')];

  test('a done that throws: the commit still returns its result and the error is thrown again from a timer', () => {
    const s = loadStore({ local: sealedLocal(L), state: { tasks: L.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    const r = s.plain(s.run(`tasksCommit({ apply(list) { list[0] = patchTaskItem(list[0], { title: 'b' }); return list; }, done() { throw new Error('a bug in done'); } })`));
    assert.equal(r.status, 'written'); // nothing propagated out of the commit
    assert.throws(() => s.advance(1), /a bug in done/); // surfaced from a timer: a page error, which the console guard fails on
    assert.equal(s.stored('hw.tasks').includes('"title":"b"'), true);
  });

  test('a queued spec whose done throws does not stop the queue: the next spec still runs', () => {
    const s = loadStore({ local: sealedLocal(L), state: { tasks: L.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    // a dialog just closed: both commits queue, then the drain runs them in order
    s.run('storeDialog("alert", "x")');
    s.run(`tasksCommit({ apply(list) { list[0] = patchTaskItem(list[0], { title: 'first' }); return list; }, done() { throw new Error('first done throws'); } })`);
    s.run(`tasksCommit({ apply(list) { list[0] = patchTaskItem(list[0], { title: 'second' }); return list; }, done(result) { globalThis.second = result.status; } })`);
    assert.equal(s.run('storeQueue.length'), 2);
    let thrown = null;
    try { s.advance(300); } catch (e) { thrown = e; }
    // the drain ran both (the error is thrown again from a timer that the same advance reaches)
    assert.equal(s.run('globalThis.second'), 'written');
    assert.ok(thrown === null || /first done throws/.test(thrown.message));
    try { s.advance(1); } catch (e) { thrown = e; }
    assert.match(String(thrown && thrown.message), /first done throws/);
    assert.equal(s.run('storeQueue.length'), 0);
  });

  test("Put back's own failed write finishes every queued spec with 'failed' and no readRaw, and a done that throws there doesn't skip the end of the decision", () => {
    const L1 = [t('t_1', 'one')];
    const s = loadStore({ local: sealedLocal(L1), state: { tasks: L1.map((x) => ({ ...x })) } });
    s.run('storeLoadBegin()');
    s.storage.map.set('hw.tasks', JSON.stringify([t('t_1', 'old tab')])); // the old tab's write: the seal no longer matches
    s.run('storeSync()');
    s.advance(250);
    assert.equal(s.questionOpen(), true);
    s.run(`tasksCommit({ revertOnFail: true, apply(list) { return list.concat([{ id: 't_q', title: 'queued' }]); }, done(result) { globalThis.queued = result; throw new Error('done of a queued spec throws'); } })`);
    s.storage.failSetItem((key) => key === 'hw.tasks');
    s.answer(true); // Put back, whose write fails
    const queued = call(s, 'globalThis.queued');
    assert.equal(queued.status, 'failed');
    assert.equal(queued.readRaw, undefined); // so a revertOnFail spec adopts nothing
    assert.equal(s.questionOpen(), false);
    assert.equal(s.run('storeDeciding'), false); // storeFinishDecision ran: later commits are not left queued
    assert.throws(() => s.advance(1), /done of a queued spec throws/);
  });
});

describe('dataURLToBlob decodes everything after the first comma (item 4)', () => {
  const bytesOf = async (s, url) => Buffer.from(await s.run(`dataURLToBlob(${JSON.stringify(url)})`).arrayBuffer());

  test('a percent-encoded data URL with a comma in it keeps its tail', async () => {
    const s = loadStore();
    assert.equal((await bytesOf(s, 'data:text/plain;charset=utf-8,one,two,three')).toString('latin1'), 'one,two,three');
    assert.equal((await bytesOf(s, 'data:text/plain,a%2Cb,c')).toString('latin1'), 'a,b,c');
  });

  test('percent-decoding goes byte by byte: %C3%A9 is two bytes, %FF is one byte (not a character), and other characters become their UTF-8 bytes', async () => {
    const s = loadStore();
    assert.deepEqual([...(await bytesOf(s, 'data:text/plain,%C3%A9'))], [0xc3, 0xa9]);
    assert.deepEqual([...(await bytesOf(s, 'data:application/octet-stream,%FF%00%fe'))], [0xff, 0x00, 0xfe]);
    assert.deepEqual([...(await bytesOf(s, 'data:text/plain,é'))], [0xc3, 0xa9]); // é typed literally
    assert.deepEqual([...(await bytesOf(s, 'data:text/plain,😀'))], [0xf0, 0x9f, 0x98, 0x80]); // a surrogate pair is one character
    assert.deepEqual([...(await bytesOf(s, 'data:text/plain,a%20b'))], [0x61, 0x20, 0x62]);
  });

  test('an invalid escape throws, and so does a URL with no comma (nothing is stored from bytes that were never read)', () => {
    const s = loadStore();
    for (const bad of ['data:text/plain,%', 'data:text/plain,%G1', 'data:text/plain,%1', 'data:text/plain,ok%ZZ', 'data:text/plain;base64', 'data:text/plain']) {
      assert.throws(() => s.run(`dataURLToBlob(${JSON.stringify(bad)})`), undefined, bad);
    }
  });

  test('base64 decodes as before (atob); bad base64 throws', async () => {
    const s = loadStore();
    assert.deepEqual([...(await bytesOf(s, 'data:application/x-y;base64,/+8A'))], [0xff, 0xef, 0x00]);
    assert.throws(() => s.run(`dataURLToBlob('data:text/plain;base64,@@@@')`));
    // a comma later in base64 data is not valid base64 and throws, where it used to be silently cut off
    assert.throws(() => s.run(`dataURLToBlob('data:text/plain;base64,aGk=,more')`));
  });

  test("the MIME rule is unchanged: the header's :(.*?); else application/octet-stream", () => {
    const s = loadStore();
    assert.equal(s.run(`dataURLToBlob('data:image/png;base64,aGk=')`).type, 'image/png');
    assert.equal(s.run(`dataURLToBlob('data:text/plain,hello')`).type, 'application/octet-stream'); // no ';' in the header
    assert.equal(s.run(`dataURLToBlob('data:,hello')`).type, 'application/octet-stream');
  });
});

describe('importFileInfo: what an import file holds (the refusal while file storage is down, and the marker question)', () => {
  const info = (entries) => call(loadStore(), `importFileInfo(${JSON.stringify(entries)})`);

  test('file data: a non-empty iconDataURL, a non-empty string iconId, an attachment with a dataURL or an id', () => {
    assert.equal(info([{ iconDataURL: 'data:,x' }]).hasFileData, true);
    assert.equal(info([{ iconId: 'f_a' }]).hasFileData, true);
    assert.equal(info([{ attachments: [{ dataURL: 'data:,x' }] }]).hasFileData, true);
    assert.equal(info([{ attachments: [{ id: 'f_a' }] }]).hasFileData, true);
    assert.equal(info([{ title: 'a' }, { iconId: null, iconDataURL: '', attachments: [] }, { iconId: '' }]).hasFileData, false);
    assert.equal(info([{ attachments: [{ name: 'only a name' }, { name: 'n', omitted: true }] }]).hasFileData, false); // v2's marker alone is no file data
  });

  test('markers: iconOmitted: true on an item or omitted: true on an attachment (strictly true)', () => {
    assert.equal(info([{ iconOmitted: true }]).hasMarkers, true);
    assert.equal(info([{ attachments: [{ name: 'n', type: 't', omitted: true }] }]).hasMarkers, true);
    assert.equal(info([{ iconOmitted: 'true' }, { iconOmitted: 1 }, { iconOmitted: false }, { attachments: [{ omitted: 1 }] }]).hasMarkers, false);
  });

  test('odd shapes are tolerated: non-object entries, a non-array attachments value, non-object attachments', () => {
    assert.deepEqual(info([null, 7, 'x', [], { attachments: 'no' }, { attachments: [null, 5, 'y', {}] }]), { hasFileData: false, hasMarkers: false });
  });
});

describe('holdsInlineData, listHoldsInlineData and the words for the causes', () => {
  test('an item holds inline data with a non-empty iconDataURL and no iconId, or an attachment entry with a dataURL (R8: an iconId wins)', () => {
    const s = loadStore();
    const holds = (item) => s.run(`holdsInlineData(${JSON.stringify(item)})`);
    assert.equal(holds({ iconDataURL: 'data:,x' }), true);
    assert.equal(holds({ iconDataURL: 'data:,x', iconId: 'f_a' }), false);
    assert.equal(holds({ iconDataURL: '' }), false);
    assert.equal(holds({ attachments: [{ id: 'f_a' }, { name: 'n', dataURL: 'data:,y' }] }), true);
    assert.equal(holds({ attachments: [{ id: 'f_a' }, null, 5] }), false);
    assert.equal(holds({ attachments: 'x' }), false);
    assert.equal(holds({}), false);
  });

  test('inline data is a dataURL and no id, everywhere (R4): an entry with both is a stored reference and makes nothing read-only', () => {
    const s = loadStore();
    const holds = (item) => s.run(`holdsInlineData(${JSON.stringify(item)})`);
    assert.equal(holds({ attachments: [{ id: 'f_a', name: 'n', type: 't', dataURL: 'data:,y' }] }), false);
    assert.equal(holds({ attachments: [{ name: 'n', type: 't', dataURL: 'data:,y' }] }), true);
    assert.equal(holds({ attachments: [{ id: 'f_a', dataURL: 'data:,y' }, { name: 'n', dataURL: 'data:,y' }] }), true); // one inline entry is enough
    assert.equal(s.run(`listHoldsInlineData([{ attachments: [{ id: 'f_a', dataURL: 'data:,y' }] }])`), false);
    // the normalizer still writes an entry that carries a dataURL back as it was read: nothing is dropped
    const entry = { id: 'f_a', name: 'n', type: 't', dataURL: 'data:,y' };
    assert.deepEqual(s.plain(s.run(`normalizeTaskItem({ attachments: [${JSON.stringify(entry)}] })`)).attachments, [entry]);
  });

  test('listHoldsInlineData looks at the object entries of a parsed list and ignores the others', () => {
    const s = loadStore();
    assert.equal(s.run(`listHoldsInlineData([null, 3, 'x', { title: 'a' }])`), false);
    assert.equal(s.run(`listHoldsInlineData([null, { title: 'a' }, { attachments: [{ dataURL: 'data:,z' }] }])`), true);
  });

  test("inlineCauseText names every cause in a fixed order joined with \"or\"; an empty Set says that file storage isn't available", () => {
    const s = loadStore();
    const text = (list) => s.run(`inlineCauseText(new Set(${JSON.stringify(list)}))`);
    assert.equal(text(['full']), 'browser storage is full');
    assert.equal(text(['unavailable']), "file storage isn't available");
    assert.equal(text(['unreadable']), "their data couldn't be read");
    assert.equal(text(['unreadable', 'full']), "browser storage is full or their data couldn't be read"); // the order does not depend on when they were recorded
    assert.equal(text(['unavailable', 'unreadable', 'full']), "browser storage is full or file storage isn't available or their data couldn't be read");
    assert.equal(text([]), "file storage isn't available");
    assert.equal(s.run('inlineCauseText(undefined)'), "file storage isn't available");
  });

  test('the cause classifier gives the move its causes: QuotaExceededError is "full", everything else "unavailable"', () => {
    const s = loadStore();
    assert.equal(s.run(`fileCauseOf({ name: 'QuotaExceededError' })`), 'full');
    for (const name of ['TimeoutError', 'AbortError', 'InvalidStateError', 'Error']) assert.equal(s.run(`fileCauseOf({ name: ${JSON.stringify(name)} })`), 'unavailable', name);
    assert.equal(s.run('fileCauseOf(undefined)'), 'unavailable');
  });
});
