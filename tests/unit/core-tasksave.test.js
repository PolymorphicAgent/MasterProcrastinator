// tests/unit/core-tasksave.test.js (v1.3.7, item 5; roadmap sections 4.4, 4.8, 4.11): `saveTask` in src/core/tasksave.js over v1.2.1's fakes with
// the real adapters (tests/helpers/store-world.js, fake-indexeddb.js), `mock.timers` driving every timer.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the Log names them): the clean-up skipped on `missing`; the
// ids chosen after each put instead of before the first; the legacy removal dropped from an icon's removal; the index of an id-less target
// resolved before the puts; the store-state check dropped; the request checked after the puts.
// v1.4.4 (item 5): `files.icon` as `{ id }`. Mutations (scratch copy): the id added to the attempt's ids; `needFiles` not passed by one of the
// four store calls.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, mock, test } from 'node:test';
import { finish, item, settle, storeWorld } from '../helpers/store-world.js';
import { sealedLocal } from '../helpers/seal.js';
import { LOCK_GEN_KEY } from '../../src/core/adapters.js';
import { saveTask } from '../../src/core/tasksave.js';

const NOW = 1_800_000_000_000;
const DAY = 24 * 3_600_000;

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

async function openTab(w, label = 'A', opts) {
  const t = w.tab(label, opts);
  stores.push(t.store);
  await finish(t.store.load(), 400);
  await t.store.idle();
  return t;
}

const listOf = (...items) => JSON.stringify(items);
const readList = (w) => JSON.parse(w.read('hw.tasks'));
const storeWrites = (w) => w.origin.log.filter((e) => e.tab !== null && e.key !== LOCK_GEN_KEY);
const fKeys = (w) => w.records().map(([k]) => k).filter((k) => k.startsWith('f_')).sort();
const putsOf = (w) => w.fake.log.filter((e) => e.ops?.includes('put') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_')));
const deletesOf = (w) => w.fake.log.filter((e) => e.ops?.includes('delete') && (e.keys ?? []).some((k) => typeof k === 'string' && k.startsWith('f_')));
const quotaOnName = (name) => ({ op, value }) => (op === 'put' && value?.name === name ? { kind: 'error', name: 'QuotaExceededError' } : undefined);
const holdPuts = (afterMs) => ({ op, key }) => (op === 'put' && typeof key === 'string' && key.startsWith('f_') ? { kind: 'late', afterMs } : undefined);

/** Another writer (an old or foreign tab) replaces the list, with its seal, and every tab hears it. */
function otherTab(w, list) {
  const sealed = sealedLocal(JSON.stringify(list));
  w.origin.write('hw.tasksSeal', sealed['hw.tasksSeal']);
  w.origin.write('hw.tasks', sealed['hw.tasks']);
}

const file = (name, type, text = name) => new File([text], name, { type });
const edit = (target, rest = {}) => ({ mode: 'edit', target, fields: {}, ...rest });
const ICON = 'f_icon0000001';
const ATT = 'f_att00000001';
const ATT2 = 'f_att00000002';
const refOf = (id, name = `${id}.txt`) => ({ id, name, type: 'text/plain' });

describe('saveTask: the puts and the one store call', () => {
  test('edit: the icon is put first, then the attachments in order; the item gets iconId and the references; the records stay (written)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [refOf(ATT)] }), item('t_b'))), files: [ATT] });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', {
      fields: { title: 'Saved' },
      files: { icon: file('pic.png', 'image/png'), attachments: [file('one.txt', 'text/plain'), file('two.bin', '')] },
    })));
    assert.equal(r.status, 'written');
    assert.equal(r.fileIds.length, 3);
    const [iconId, id1, id2] = r.fileIds;
    assert.equal(new Set(r.fileIds).size, 3);
    const it = readList(w)[0];
    assert.equal(it.title, 'Saved');
    assert.equal(it.iconId, iconId);
    assert.deepEqual(it.attachments, [refOf(ATT), { id: id1, name: 'one.txt', type: 'text/plain' }, { id: id2, name: 'two.bin', type: 'application/octet-stream' }]);
    assert.deepEqual(putsOf(w).map((e) => e.keys[0]), r.fileIds, 'puts in order: icon first');
    assert.deepEqual(fKeys(w), [ATT, ...r.fileIds].sort(), 'written keeps the records');
    assert.deepEqual(deletesOf(w), []);
    const rec = w.record(id1);
    assert.deepEqual([rec.name, rec.type], ['one.txt', 'text/plain']);
    assert.equal(await rec.blob.text(), 'one.txt');
    assert.deepEqual([w.record(id2).name, w.record(id2).type], ['two.bin', 'application/octet-stream'], 'an empty type is octet-stream');
    assert.equal(readList(w)[1].title, 't_b', 'the neighbour is untouched');
  });

  test('the stored type is the blob\'s own, whatever the bytes say (svg and html are labels, never trusted); a Blob with no name is stored with ""', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', {
      files: { icon: file('i.svg', 'image/svg+xml', '<svg/>'), attachments: [file('p.html', 'text/html', '<script></script>'), new Blob(['x'], { type: 'text/plain' })] },
    })));
    assert.equal(r.status, 'written');
    const types = r.fileIds.map((id) => [w.record(id).name, w.record(id).type]);
    assert.deepEqual(types, [['i.svg', 'image/svg+xml'], ['p.html', 'text/html'], ['', 'text/plain']]);
    assert.deepEqual(readList(w)[0].attachments.map((x) => [x.name, x.type]), [['p.html', 'text/html'], ['', 'text/plain']]);
  });

  test('every id is chosen before the first put (mutation: an id chosen just before its put)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const events = [];
    const original = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    w.fake.onRequest = ({ op, key }) => {
      if (op === 'put' && typeof key === 'string' && key.startsWith('f_')) events.push('put');
      return undefined;
    };
    const spy = mock.method(globalThis.crypto, 'getRandomValues', (array) => {
      events.push('rand');
      return original(array);
    });
    try {
      const r = await finish(saveTask(a.store, edit('t_a', { files: { icon: file('i.png', 'image/png'), attachments: [file('a.txt', 'text/plain'), file('b.txt', 'text/plain')] } })));
      assert.equal(r.status, 'written');
    } finally {
      spy.mock.restore();
    }
    const firstPut = events.indexOf('put');
    assert.ok(firstPut >= 3, `at least three draws (one id each) before the first put, saw ${events.slice(0, firstPut + 1).join(',')}`);
    assert.equal(events.filter((e) => e === 'put').length, 3);
  });

  test('new: addItem with the changed fields and the place; Save as new puts under new ids each attempt and keeps the source\'s fields', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), item('t_b'))), files: [ATT] });
    const a = await openTab(w);
    const from = JSON.stringify(item('t_gone', { title: 'Deleted elsewhere', future: { x: 1 }, kind: 'event', attachments: [refOf(ATT)], color: '#abc' }));
    const r1 = await finish(saveTask(a.store, { mode: 'new', from, fields: { title: 'Back again' }, removeIds: [], files: { attachments: [file('n.txt', 'text/plain')] }, place: { before: ['t_a'] } }));
    assert.equal(r1.status, 'written');
    assert.match(r1.id, /^t_[a-z0-9]{12}$/);
    assert.equal(typeof r1.json, 'string');
    const list = readList(w);
    assert.deepEqual(list.map((x) => x.id), [r1.id, 't_a', 't_b']);
    assert.deepEqual([list[0].title, list[0].future, list[0].kind, list[0].color], ['Back again', { x: 1 }, 'event', '#abc']);
    assert.deepEqual(list[0].attachments.map((x) => x.id), [ATT, r1.fileIds[0]]);
    assert.equal(r1.json, JSON.stringify(list[0]));
    const r2 = await finish(saveTask(a.store, { mode: 'new', from, fields: { title: 'Again' }, files: { attachments: [file('n.txt', 'text/plain')] } }));
    assert.notEqual(r2.fileIds[0], r1.fileIds[0], 'every attempt puts afresh under new ids');
    assert.equal(readList(w).at(-1).id, r2.id, 'no place: at the end (the caller gives the top)');
    const r3 = await finish(saveTask(a.store, { mode: 'new', fields: { title: 'Plain' } }));
    assert.equal(r3.status, 'written');
    assert.deepEqual(r3.fileIds, []);
  });

  test('new with place.top lands at index 0 even when the list starts with id-less items, for New and for Save as new', async () => {
    const anon = (title) => ({ title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1, completedAt: null });
    const w = storeWorld({ initial: sealedLocal(JSON.stringify([anon('one'), anon('two'), item('t_a')])) });
    const a = await openTab(w);
    const r1 = await finish(saveTask(a.store, { mode: 'new', fields: { title: 'NEW' }, place: { top: true } }));
    const r2 = await finish(saveTask(a.store, { mode: 'new', from: JSON.stringify(item('t_gone', { title: 'Gone' })), fields: { title: 'COPY' }, place: { top: true } }));
    assert.equal(r1.status, 'written');
    assert.equal(r2.status, 'written');
    assert.deepEqual(readList(w).map((x) => x.title), ['COPY', 'NEW', 'one', 'two', 't_a']);
  });

  test('removeIds go through attachmentChanges: the stored file is released (queued 24 h), another tab\'s added entry is kept', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { attachments: [refOf(ATT)] }))), files: [ATT, ATT2] });
    const a = await openTab(w);
    otherTab(w, [item('t_a', { attachments: [refOf(ATT), refOf(ATT2)] })]);
    const r = await finish(saveTask(a.store, edit('t_a', { removeIds: [ATT] })));
    assert.equal(r.status, 'written');
    assert.deepEqual(readList(w)[0].attachments, [refOf(ATT2)]);
    assert.deepEqual(w.queue(), [{ id: ATT, notBefore: NOW + DAY }]);
  });

  test('an unchanged edit is a noop with no write and no ids; a name in remove goes through', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { dueTime: '10:00', kind: 'task' }))) });
    const a = await openTab(w);
    const n = storeWrites(w).length;
    const r = await finish(saveTask(a.store, edit('t_a', { fields: { title: 't_a' } })));
    assert.equal(r.status, 'noop');
    assert.deepEqual(r.fileIds, []);
    assert.equal(storeWrites(w).length, n);
    const r2 = await finish(saveTask(a.store, edit('t_a', { remove: ['dueTime'] })));
    assert.equal(r2.status, 'written');
    assert.equal('dueTime' in readList(w)[0], false);
  });
});

describe('saveTask: the icon\'s removal', () => {
  test('\'remove\' sends iconId null with the legacy keys: an item with a leftover iconDataURL beside its iconId saves (mutation: the legacy removal dropped)', async () => {
    const leftover = item('t_a', { iconId: ICON, iconDataURL: 'data:image/png;base64,AAAA', iconName: 'old.png', iconType: 'image/png' });
    const w = storeWorld({ initial: sealedLocal(listOf(leftover)), files: [ICON] });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', { files: { icon: 'remove' } })));
    assert.equal(r.status, 'written');
    const it = readList(w)[0];
    assert.equal(it.iconId, null);
    for (const name of ['iconDataURL', 'iconName', 'iconType']) assert.equal(name in it, false, name);
    assert.deepEqual(r.fileIds, []);
    assert.deepEqual(w.queue(), [{ id: ICON, notBefore: NOW + DAY }], 'the released icon is queued by the store');
    assert.deepEqual(putsOf(w), []);
  });

  test('a new icon replaces a stored one and a leftover legacy icon; the old one is queued', async () => {
    const leftover = item('t_a', { iconId: ICON, iconDataURL: 'data:image/png;base64,AAAA' });
    const w = storeWorld({ initial: sealedLocal(listOf(leftover)), files: [ICON] });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', { files: { icon: file('new.png', 'image/png') } })));
    assert.equal(r.status, 'written');
    const it = readList(w)[0];
    assert.equal(it.iconId, r.fileIds[0]);
    assert.equal('iconDataURL' in it, false);
    assert.deepEqual(w.queue().map((e) => e.id), [ICON]);
  });

  test('new with a source: an icon removal clears iconId and a leftover', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON] });
    const a = await openTab(w);
    const from = JSON.stringify(item('t_gone', { iconId: ICON, iconDataURL: 'data:image/png;base64,AAAA' }));
    const r = await finish(saveTask(a.store, { mode: 'new', from, fields: {}, files: { icon: 'remove' } }));
    assert.equal(r.status, 'written');
    const it = readList(w).at(-1);
    assert.equal(it.iconId, null);
    assert.equal('iconDataURL' in it, false);
  });
});

describe('saveTask: what an attempt that did not write leaves behind', () => {
  test('a failed put: the ids already put and the failed one are cleaned up, nothing is written, the result says stage files', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const before = w.read('hw.tasks');
    w.fake.onRequest = quotaOnName('b.txt');
    const r = await finish(saveTask(a.store, edit('t_a', { files: { icon: file('i.png', 'image/png'), attachments: [file('a.txt', 'text/plain'), file('b.txt', 'text/plain'), file('c.txt', 'text/plain')] } })));
    w.fake.onRequest = undefined;
    await settle(50);
    assert.deepEqual([r.status, r.cause, r.stage], ['failed', 'full', 'files']);
    assert.equal(r.fileIds.length, 4);
    assert.equal(w.read('hw.tasks'), before);
    assert.deepEqual(fKeys(w), [], 'no record is left');
    const deleted = deletesOf(w).flatMap((e) => e.keys);
    assert.ok(r.fileIds.slice(0, 3).every((id) => deleted.includes(id)), 'the two put and the one that threw are deleted');
  });

  test('every non-written result cleans up at once: missing, inline refused, a failed hw.tasks write; written keeps', async () => {
    const INLINE = { ...item('t_inl'), attachments: [{ name: 'x.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' }] };
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), INLINE)) });
    const a = await openTab(w);
    const pair = () => ({ icon: file('i.png', 'image/png'), attachments: [file('a.txt', 'text/plain')] });
    // missing: the target is not in the list
    const missing = await finish(saveTask(a.store, edit('t_nobody', { fields: { title: 'x' }, files: pair() })));
    assert.equal(missing.status, 'missing');
    assert.equal(missing.fileIds.length, 2);
    await settle(50);
    assert.deepEqual(fKeys(w), []);
    // refused: an inline item
    const refused = await finish(saveTask(a.store, edit('t_inl', { fields: { title: 'x' }, files: pair() })));
    assert.deepEqual([refused.status, refused.reason], ['refused', 'inline']);
    await settle(50);
    assert.deepEqual(fKeys(w), []);
    // failed: the hw.tasks write does not fit (a v2 write that fails wrote nothing, section 4.11)
    const before = w.read('hw.tasks');
    w.origin.failWrites(({ key }) => key === 'hw.tasks');
    const failed = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, files: pair() })));
    w.origin.failWrites(null);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.fileIds.length, 2);
    await settle(50);
    assert.equal(w.read('hw.tasks'), before);
    assert.deepEqual(fKeys(w), [], 'the failed write\'s records are cleaned up at once');
    // written keeps
    const ok = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, files: pair() })));
    assert.equal(ok.status, 'written');
    assert.deepEqual(fKeys(w), [...ok.fileIds].sort());
  });

  test('a store that closes during the puts gives its refusal and the records are cleaned up', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    w.fake.onRequest = holdPuts(300);
    const p = saveTask(a.store, edit('t_a', { files: { attachments: [file('a.txt', 'text/plain')] } }));
    await settle(10);
    const closing = a.store.close();
    const r = await finish(p, 1000);
    w.fake.onRequest = undefined;
    await finish(closing, 200);
    assert.deepEqual([r.status, r.reason], ['refused', 'closed']);
    assert.equal(r.fileIds.length, 1);
    assert.deepEqual(fKeys(w), []);
  });

  test('a store call that rejects after the puts rejects saveTask and deletes nothing', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const boom = new Error('store bug');
    const broken = { ...a.store, updateItem: () => Promise.reject(boom) };
    await assert.rejects(finish(saveTask(broken, edit('t_a', { files: { attachments: [file('a.txt', 'text/plain')] } }))), (err) => err === boom);
    await settle(50);
    assert.equal(fKeys(w).length, 1, 'the record is still there');
    assert.deepEqual(deletesOf(w), []);
  });

  test('a vanished id-less target is missing with no store call and its records cleaned up (mutation: the clean-up skipped)', async () => {
    const anon = { title: 'anon', due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1, completedAt: null };
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), anon)) });
    const a = await openTab(w);
    const json = a.store.itemJSON(1);
    otherTab(w, [item('t_a')]); // another tab deleted it
    await settle(400);
    let calls = 0;
    const spy = { ...a.store, updateItem: (...args) => { calls++; return a.store.updateItem(...args); } };
    const r = await finish(saveTask(spy, edit({ json }, { fields: { title: 'x' }, files: { attachments: [file('a.txt', 'text/plain')] } })));
    assert.equal(r.status, 'missing');
    assert.equal(r.fileIds.length, 1);
    assert.equal(calls, 0);
    await settle(50);
    assert.deepEqual(fKeys(w), []);
  });
});

describe('saveTask: an icon that is already stored, by id (v1.4.4)', () => {
  const GONE = 'f_gone0000001';
  const OLD = 'f_old00000001';
  const byId = (id = ICON) => ({ id });
  const anon = (title) => ({ title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1, completedAt: null });
  const protectedIds = (w) => JSON.parse(w.read('mp.protectedFiles') ?? '[]');
  const onGet = (id, rule) => ({ op, key }) => (op === 'get' && key === id ? rule : undefined);

  test('edit: the item takes the id with no put and no id of its own; the old icon is queued', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a', { iconId: OLD, iconDataURL: 'data:image/png;base64,AAAA' }))), files: [ICON, OLD] });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', { files: { icon: byId() } })));
    assert.equal(r.status, 'written');
    assert.deepEqual(r.fileIds, []);
    const it = readList(w)[0];
    assert.equal(it.iconId, ICON);
    assert.equal('iconDataURL' in it, false, 'the leftover goes, as with a new picture');
    assert.deepEqual(putsOf(w), []);
    assert.deepEqual(w.queue().map((e) => e.id), [OLD]);
    assert.deepEqual(fKeys(w), [ICON, OLD].sort());
  });

  test('new and Save as new: the new item takes the id, over the source\'s own icon', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON, OLD] });
    const a = await openTab(w);
    const r1 = await finish(saveTask(a.store, { mode: 'new', fields: { title: 'Plain' }, files: { icon: byId() } }));
    assert.equal(r1.status, 'written');
    const from = JSON.stringify(item('t_gone', { iconId: OLD }));
    const r2 = await finish(saveTask(a.store, { mode: 'new', from, fields: {}, files: { icon: byId() } }));
    assert.equal(r2.status, 'written');
    assert.deepEqual(readList(w).slice(1).map((t) => t.iconId), [ICON, ICON]);
    assert.deepEqual([r1.fileIds, r2.fileIds], [[], []]);
    assert.deepEqual(putsOf(w), []);
    assert.deepEqual(deletesOf(w), []);
  });

  // one row per store call of saveTask: each must ask the store to look for the record (mutation: needFiles left out of one of them)
  const PATHS = [
    ['edit by id', () => edit('t_a', { files: { icon: byId(GONE) } })],
    ['edit of an id-less item', (a) => edit({ json: a.store.itemJSON(1) }, { files: { icon: byId(GONE) } })],
    ['edit by id and JSON', (a) => edit({ id: 't_a', json: a.store.itemJSON(0) }, { files: { icon: byId(GONE) } })],
    ['new', () => ({ mode: 'new', fields: { title: 'x' }, files: { icon: byId(GONE) } })],
  ];
  for (const [label, request] of PATHS) {
    test(`${label}: a file that is gone is refused file-gone, and nothing is written`, async () => {
      const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), anon('one'))), files: [ICON] });
      const a = await openTab(w);
      const before = w.read('hw.tasks');
      const r = await finish(saveTask(a.store, request(a)));
      assert.deepEqual([r.status, r.reason, r.ids, r.fileIds], ['refused', 'file-gone', [GONE], []]);
      assert.equal(w.read('hw.tasks'), before);
    });
  }

  for (const [label, arrange, want] of [
    ['a failed hw.tasks write', (w) => w.origin.failWrites(({ key }) => key === 'hw.tasks'), { status: 'failed' }],
    ['a file that is gone', () => {}, { status: 'refused', reason: 'file-gone' }],
  ]) {
    test(`an attachment put beside the id, then ${label}: only the attachment is cleaned up (mutation: the id added to the ids)`, async () => {
      const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON] });
      const a = await openTab(w);
      const before = w.read('hw.tasks');
      arrange(w);
      const icon = label === 'a file that is gone' ? byId(GONE) : byId();
      const r = await finish(saveTask(a.store, edit('t_a', { files: { icon, attachments: [file('a.txt', 'text/plain')] } })));
      w.origin.failWrites(null);
      await settle(50);
      for (const [name, value] of Object.entries(want)) assert.equal(r[name], value, name);
      assert.equal(r.fileIds.length, 1, 'the attachment only');
      const deleted = deletesOf(w).flatMap((e) => e.keys);
      assert.deepEqual(deleted, r.fileIds, 'nothing but the attachment was deleted');
      assert.equal(w.read('hw.tasks'), before);
      assert.equal(protectedIds(w).includes(ICON), false);
    });
  }

  test('the icon by id beside new attachments: the references are the attachments\' own ids', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON] });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit('t_a', { files: { icon: byId(), attachments: [file('one.txt', 'text/plain'), file('two.txt', 'text/plain')] } })));
    assert.equal(r.status, 'written');
    assert.equal(r.fileIds.length, 2);
    assert.deepEqual(readList(w)[0].attachments.map((x) => [x.id, x.name]), [[r.fileIds[0], 'one.txt'], [r.fileIds[1], 'two.txt']]);
    assert.equal(readList(w)[0].iconId, ICON);
  });

  for (const [how, rule, advance] of [['rejects', { kind: 'error', name: 'UnknownError' }, 0], ['times out', { kind: 'never' }, 120_000]]) {
    test(`a look that ${how} after a good load is failed / look and writes nothing`, async () => {
      const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON] });
      const a = await openTab(w);
      assert.equal(a.store.state().files, 'available');
      const before = w.read('hw.tasks');
      w.fake.onRequest = onGet(ICON, rule);
      const r = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, files: { icon: byId() } })), advance);
      w.fake.onRequest = undefined;
      assert.deepEqual([r.status, r.stage, r.fileIds], ['failed', 'look', []]);
      assert.equal(w.read('hw.tasks'), before);
    });
  }

  test('files unavailable: refused / files from the store, nothing written', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))), files: [ICON] });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = await openTab(w);
    const n = storeWrites(w).length;
    const r = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, files: { icon: byId() } })));
    assert.deepEqual([r.status, r.reason, r.fileIds], ['refused', 'files', []]);
    assert.equal(storeWrites(w).length, n);
  });
});

describe('saveTask: files that cannot be put', () => {
  test('files unavailable: refused / files, nothing put, nothing written; an edit with no files still saves', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    w.fake.onOpen = () => ({ kind: 'error', name: 'UnknownError' });
    const a = await openTab(w);
    assert.equal(a.store.state().files, 'unavailable');
    const n = storeWrites(w).length;
    const r = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, files: { attachments: [file('a.txt', 'text/plain')] } })));
    assert.deepEqual([r.status, r.reason, r.fileIds], ['refused', 'files', []]);
    assert.equal(storeWrites(w).length, n);
    assert.deepEqual(putsOf(w), []);
    const ok = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, removeIds: [], files: { icon: 'remove' } })));
    assert.equal(ok.status, 'written', 'an icon removal needs no file put');
    assert.equal(readList(w)[0].title, 'x');
  });

  test('a read-only store (schema-newer) refuses with its shape and puts nothing (mutation: the state check dropped)', async () => {
    const w = storeWorld({ initial: { ...sealedLocal(listOf(item('t_a'))), 'hw.schema': '3' } });
    const a = await openTab(w);
    assert.deepEqual([a.store.state().phase, a.store.state().readOnly, a.store.state().files], ['read-only', 'schema-newer', 'available']);
    const r = await finish(saveTask(a.store, edit('t_a', { fields: { title: 'x' }, files: { attachments: [file('a.txt', 'text/plain')] } })));
    assert.deepEqual([r.status, r.reason, r.why, r.fileIds], ['refused', 'read-only', 'schema-newer', []]);
    assert.deepEqual(putsOf(w), []);
    assert.equal(storeWrites(w).length, 0);
  });

  test('every state that would refuse gives the store\'s refusal and no put, with files available', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const real = a.store.state();
    const states = [
      [{ phase: 'new' }, 'not-loaded'], [{ phase: 'loading' }, 'not-loaded'], [{ phase: 'closed' }, 'closed'],
      [{ phase: 'read-only', readOnly: 'unreadable' }, 'read-only'], [{ pendingForeign: { source: 'shadow', cause: 'x' } }, 'foreign-pending'],
    ];
    for (const [change, reason] of states) {
      const stub = { ...a.store, state: () => ({ ...real, ...change }) };
      const r = await finish(saveTask(stub, edit('t_a', { files: { attachments: [file('a.txt', 'text/plain')] } })));
      assert.deepEqual([r.status, r.reason, r.fileIds], ['refused', reason, []], reason);
    }
    assert.deepEqual(putsOf(w), []);
  });
});

describe('saveTask: an id-less target is found after the puts', () => {
  const anon = (title) => ({ title, due: '', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1, updatedAt: 1, completedAt: null });

  test('found by its JSON: the item is saved, gets a fresh id, and a same-looking neighbour is untouched', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'), anon('one'), anon('two'))) });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit({ json: a.store.itemJSON(2) }, { fields: { title: 'two edited' } })));
    assert.equal(r.status, 'written');
    const list = readList(w);
    assert.deepEqual(list.map((x) => x.title), ['t_a', 'one', 'two edited']);
    assert.match(list[2].id, /^t_/);
    assert.equal('id' in list[1], false, 'the neighbour has still no id');
  });

  for (const [label, start] of [
    ['a null before it', [null, anon('one'), anon('two')]],
    ['a string and a number before it', ['x', 7, item('t_a'), anon('two')]],
    ['non-object entries between and after', [anon('one'), null, 3, anon('two'), 'tail']],
  ]) {
    test(`${label}: the id-less item is found by its JSON among the views' own list indexes and edited, the non-object entries stay (mutation: the scan stops at views.length)`, async () => {
      const w = storeWorld({ initial: sealedLocal(JSON.stringify(start)) });
      const a = await openTab(w);
      const views = a.store.tasks().views;
      assert.ok(views.length < start.length, 'the list holds entries that have no view');
      const target = views.find((v) => v.title === 'two');
      assert.ok(target.index >= views.length, 'the item sits beyond views.length, where the old scan never looked');
      const r = await finish(saveTask(a.store, edit({ json: a.store.itemJSON(target.index) }, { fields: { title: 'two edited' } })));
      assert.equal(r.status, 'written');
      const list = readList(w);
      assert.equal(list.length, start.length);
      assert.deepEqual(list.map((x) => (x !== null && typeof x === 'object' ? x.title : x)), start.map((x) => (x === null || typeof x !== 'object' ? x : x.title === 'two' ? 'two edited' : x.title)));
      assert.match(list[target.index].id, /^t_/);
    });
  }

  for (const [label, change] of [
    ['the shown list is reordered while a put is held', (list) => [list[2], list[0], list[1]]],
    ['an item above is deleted while a put is held', (list) => [list[1], list[2]]],
  ]) {
    test(`${label}: the edit still lands on the JSON-equal item and the neighbour is unchanged (mutation: the index resolved before the puts)`, async () => {
      const start = [anon('first'), item('t_mid'), anon('target')];
      const w = storeWorld({ initial: sealedLocal(JSON.stringify(start)) });
      const a = await openTab(w);
      const json = a.store.itemJSON(2);
      w.fake.onRequest = holdPuts(1000);
      const p = saveTask(a.store, edit({ json }, { fields: { title: 'edited' }, files: { attachments: [file('a.txt', 'text/plain')] } }));
      await settle(20);
      otherTab(w, change(start));
      await settle(500); // the store adopts it while the put is held
      assert.notEqual(a.store.itemJSON(2), json, 'the shown list moved under the held put');
      const r = await finish(p, 1500);
      w.fake.onRequest = undefined;
      assert.equal(r.status, 'written');
      const list = readList(w);
      const edited = list.filter((x) => x.title === 'edited');
      assert.equal(edited.length, 1);
      assert.equal(edited[0].attachments.length, 1, 'the target got the file');
      const others = list.filter((x) => x.title !== 'edited');
      assert.deepEqual(others.map((x) => x.title).sort(), change(start).filter((x) => x.title !== 'target').map((x) => x.title).sort());
      assert.ok(others.every((x) => x.attachments.length === 0 && x.updatedAt === (x.id === 't_mid' ? 1_799_000_000_000 : 1)), 'no neighbour changed');
    });
  }
});

describe('saveTask: an id that two items hold is checked by the JSON of the item that was opened', () => {
  const dup = (title) => item('t_x', { title });
  const target = (a) => ({ id: 't_x', json: a.store.itemJSON(0) });
  const titles = (w) => readList(w).map((x) => x.title);

  test('the first occurrence still first and unchanged: the edit lands on it, its twin is untouched', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(dup('one'), dup('two'), item('t_o'))) });
    const a = await openTab(w);
    const r = await finish(saveTask(a.store, edit(target(a), { fields: { title: 'one edited' } })));
    assert.equal(r.status, 'written');
    assert.deepEqual(titles(w), ['one edited', 'two', 't_o']);
  });

  for (const [label, change] of [
    ['another tab deletes the first one', (list) => [list[1], list[2]]],
    ['another tab moves the first one below its twin', (list) => [list[1], list[0], list[2]]],
    ['another tab changes the first one', (list) => [{ ...list[0], title: 'one changed elsewhere' }, list[1], list[2]]],
  ]) {
    test(`${label}: the result is missing, nothing is written and the staged file is cleaned up (mutation: the target sent as the id alone)`, async () => {
      const start = [dup('one'), dup('two'), item('t_o')];
      const w = storeWorld({ initial: sealedLocal(JSON.stringify(start)) });
      const a = await openTab(w);
      const t = target(a);
      otherTab(w, change(start));
      await settle(500);
      const before = w.read('hw.tasks');
      const n = storeWrites(w).length;
      const r = await finish(saveTask(a.store, edit(t, { fields: { title: 'edited' }, files: { attachments: [file('n.txt', 'text/plain')] } })));
      assert.equal(r.status, 'missing');
      assert.equal(r.fileIds.length, 1);
      assert.equal(w.read('hw.tasks'), before, 'the twin was not renamed');
      assert.equal(storeWrites(w).length, n);
      assert.deepEqual(fKeys(w), [], 'the put record was deleted at once');
    });
  }
});

describe('saveTask: the attempt is counted, and the request is checked whole before any id', () => {
  test('store.track counts the attempt: idle() waits for it', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    w.fake.onRequest = holdPuts(500);
    assert.equal(a.store.pending().save, 0);
    const p = saveTask(a.store, edit('t_a', { files: { attachments: [file('a.txt', 'text/plain')] } }));
    await settle(20);
    assert.ok(a.store.pending().save >= 1, 'the attempt is pending');
    let idled = false;
    a.store.idle({ kinds: ['save'] }).then(() => { idled = true; });
    await settle(100);
    assert.equal(idled, false);
    const r = await finish(p, 800);
    w.fake.onRequest = undefined;
    assert.equal(r.status, 'written');
    await finish(a.store.idle({ kinds: ['save'] }));
    assert.equal(a.store.pending().save, 0);
  });

  const f = (name) => file(name, 'text/plain');
  const FILES = { attachments: [f('a.txt')] };
  const inline = JSON.stringify({ ...item('t_i'), attachments: [{ name: 'x.txt', type: 'text/plain', dataURL: 'data:text/plain;base64,QQ==' }] });
  const bad = [
    ['no request', undefined], ['a string', 'x'], ['an unknown name', { ...edit('t_a'), extra: 1 }], ['no mode', { target: 't_a' }], ['a bad mode', { mode: 'dup', target: 't_a' }],
    ['edit without a target', { mode: 'edit' }], ['edit with an empty id', edit('')], ['edit with { index }', edit({ index: 0 })], ['edit with a { json, x }', edit({ json: '{}', x: 1 })],
    ['edit with { id } alone', edit({ id: 't_a' })], ['edit with { id, json, x }', edit({ id: 't_a', json: '{}', x: 1 })], ['edit with { id: "", json }', edit({ id: '', json: '{}' })],
    ['edit with { id: 5, json }', edit({ id: 5, json: '{}' })], ['edit with { id, json: "" }', edit({ id: 't_a', json: '' })],
    ['edit with from', edit('t_a', { from: '{}' })], ['edit with place', edit('t_a', { place: {} })], ['new with a target', { mode: 'new', target: 't_a' }],
    ['new with place.top 1', { mode: 'new', place: { top: 1 } }], ['new with place.top beside before', { mode: 'new', place: { top: true, before: [] } }],
    ['new with a bad place', { mode: 'new', place: [] }], ['new with a bad place side', { mode: 'new', place: { before: 'x' } }],
    ['new with remove names', { mode: 'new', remove: ['dueTime'] }],
    ['from that is not JSON', { mode: 'new', from: 'nope {' }], ['from that is an array', { mode: 'new', from: '[]' }], ['from that is a number', { mode: 'new', from: '5' }],
    ['from that holds inline data', { mode: 'new', from: inline }], ['from that is an object', { mode: 'new', from: {} }],
    ['fields that is not an object', edit('t_a', { fields: 5 })], ['a field that is invalid', edit('t_a', { fields: { title: 5 } })], ['an unknown field', edit('t_a', { fields: { nope: 1 } })],
    ['fields naming id', edit('t_a', { fields: { id: 'x' } })], ['fields naming updatedAt', edit('t_a', { fields: { updatedAt: 5 } })],
    ['fields naming iconId', edit('t_a', { fields: { iconId: 'f_x' } })], ['fields naming attachments', edit('t_a', { fields: { attachments: [] } })],
    ['remove that is not names', edit('t_a', { remove: [5] })], ['remove naming a field that may not go', edit('t_a', { remove: ['title'] })],
    ['removeIds that is not strings', edit('t_a', { removeIds: [5] })], ['removeIds that is a string', edit('t_a', { removeIds: 'f_x' })],
    ['files that is not an object', edit('t_a', { files: [] })], ['files with an unknown name', edit('t_a', { files: { ...FILES, more: [] } })],
    ['an icon that is a string but not remove', edit('t_a', { files: { ...FILES, icon: 'keep' } })], ['an icon that is a plain object', edit('t_a', { files: { ...FILES, icon: { size: 1 } } })],
    ['attachments that is not an array', edit('t_a', { files: { attachments: f('a.txt') } })], ['an attachment that is a string', edit('t_a', { files: { attachments: [f('a.txt'), 'x'] } })],
    // v1.4.4: an icon by id is exactly { id }, with a file id
    ['an icon { id, x }', edit('t_a', { files: { ...FILES, icon: { id: 'f_icon0000001', x: 1 } } })], ['an icon with a backup id', edit('t_a', { files: { ...FILES, icon: { id: 'b_daily_1' } } })],
    ['an icon with a number id', edit('t_a', { files: { ...FILES, icon: { id: 5 } } })], ['an icon that is an empty object', edit('t_a', { files: { ...FILES, icon: {} } })],
    ['an icon that is an array', edit('t_a', { files: { ...FILES, icon: ['f_icon0000001'] } })],
  ];

  test('a caller\'s mistake rejects with a TypeError naming saveTask, never a value, and puts nothing, even with good files in the request (mutation: checked after the puts)', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    const n = storeWrites(w).length;
    for (const [label, request] of bad) {
      const withFiles = request !== null && typeof request === 'object' && !Array.isArray(request) && request.files === undefined ? { ...request, files: { icon: f('i.png'), attachments: [f('a.txt')] } } : request;
      await assert.rejects(saveTask(a.store, withFiles), (err) => err instanceof TypeError && /^saveTask: /.test(err.message) && !/secret|nope \{|t_i|x\b.*value/.test(err.message), label);
    }
    for (const stub of [null, {}, { ...a.store, track: undefined }]) {
      await assert.rejects(saveTask(stub, edit('t_a')), (err) => err instanceof TypeError && /^saveTask: /.test(err.message));
    }
    assert.deepEqual(putsOf(w), [], 'no id was chosen, no put was made');
    assert.equal(storeWrites(w).length, n);
    assert.equal(a.store.pending().save, 0, 'a mistake is not an attempt');
  });

  test('the request is checked synchronously: a mistake rejects before anything is awaited', async () => {
    const w = storeWorld({ initial: sealedLocal(listOf(item('t_a'))) });
    const a = await openTab(w);
    let stateCalls = 0;
    const spy = { ...a.store, state: () => { stateCalls++; return a.store.state(); } };
    const p = saveTask(spy, { mode: 'edit' });
    assert.equal(stateCalls, 0, 'the store was not even asked');
    await assert.rejects(p, TypeError);
  });
});
