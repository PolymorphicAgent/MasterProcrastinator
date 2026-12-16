// tests/unit/core-inline.test.js (v1.2.4, part 1): the pure part of src/core/inline.js against classic 1.1's own code. Classic is
// loaded with `loadStore()` (tests/helpers/store-vm.js reads js/store.js through classicPath) and its `dataURLToBlob` and
// `patchTaskItem` are run on the same data as v2's `dataURLToBlob`, `planItem` and `casPatch`.
//
// Every fixture is parsed with v2's `parseJSON`, as core-classic-parity.test.js does, so an item with a reserved key compares equal;
// classic gets the same values as JSON text (a vm has its own Array and Object).
//
// Mutations this file must fail on (shown once in a scratch copy, never committed): the decoder that keeps the data only up to a second
// comma; the MIME default 'text/plain'; the icon name fallback 'file'; a compare-and-swap that replaces any inline entry without
// comparing `dataURL`; an icon patched while `iconId` is set; entries matched by index instead of through the queue.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { casPatch, dataURLToBlob, jobFileIds, planItem } from '../../src/core/inline.js';
import { holdsInlineData, isObj, parseJSON } from '../../src/core/schema.js';
import { loadStore } from '../helpers/store-vm.js';

const FIXTURES = new URL('../fixtures/', import.meta.url);
const plain = (v) => JSON.parse(JSON.stringify(v));
const classic = loadStore();

/** Every item of every v1-* and v2-* fixture (`local['hw.tasks']` when it is an array, plus the top-level `tasks`), as { file, item }. */
function fixtureItems() {
  const out = [];
  for (const file of fs.readdirSync(FIXTURES).filter((f) => /^v[12]-.*\.json$/.test(f)).sort()) {
    const data = parseJSON(fs.readFileSync(new URL(file, FIXTURES), 'utf8'));
    const items = [];
    if (isObj(data) && isObj(data.local) && Array.isArray(data.local['hw.tasks'])) items.push(...data.local['hw.tasks']);
    if (isObj(data) && Array.isArray(data.tasks)) items.push(...data.tasks);
    for (const item of items) if (isObj(item)) out.push({ file, item });
  }
  return out;
}
const inlineItems = fixtureItems().filter(({ item }) => holdsInlineData(item));

const bytesOf = async (blob) => Buffer.from(await blob.arrayBuffer());

/** Classic's decoder on `value` (a string or any other value): a { bytes, type } or { threw: true }. */
async function classicDecode(value) {
  classic.sandbox.__d = value;
  let blob;
  try {
    blob = classic.run('dataURLToBlob(__d)');
  } catch {
    return { threw: true };
  }
  return { bytes: await bytesOf(blob), type: blob.type };
}
async function v2Decode(value) {
  let blob;
  try {
    blob = dataURLToBlob(value);
  } catch {
    return { threw: true };
  }
  return { bytes: await bytesOf(blob), type: blob.type };
}

describe('dataURLToBlob against classic', () => {
  const corpus = [
    'data:image/png;base64,iVBORw0KGgo=',
    'data:text/plain;base64,aGVsbG8gd29ybGQ=',
    'data:text/plain;base64,aGVsbG8gd29ybGQ', // no padding: atob accepts it
    'data:,a%20b',
    'data:text/plain;charset=utf-8,a%2Cb,c', // a comma in the data: the data starts after the FIRST comma
    'data:text/plain,a,b,c',
    'data:text/plain;base64,aGk=,aGk=', // base64 and a second comma: atob fails on it in both
    'data:text/plain,héllo', // UTF-8 bytes
    'data:text/plain,\u{1F600} smile', // a code point above U+FFFF
    'data:text/plain,%e2%82%AC', // an escaped UTF-8 euro, either case of hex
    'data:text/plain,100%25',
    'data:;base64,',
    'data:,',
    ',',
    'x,y',
    'data:text/plain',
    'data:text/plain;base64',
    'data:image/svg+xml;utf8,<svg></svg>',
    'data:image/png;base64,$$$not base64',
    'data:text/plain,%zz',
    'data:text/plain,%4',
    'data:text/plain,abc%',
    'data:text/plain,%',
    'data:application/octet-stream,xyz', // no `;` in the header: the type is the default
    'data:text/plain,xyz', // no `;`: the default type, not text/plain
    'data:text/plain;,xyz',
    'data:;base64,YQ==',
    'data:image/png;name=a:b;base64,YQ==', // the non-greedy `:(.*?);` takes the first
    '',
    'no comma at all',
  ];

  test('a written-out corpus: the same bytes and type, or both throw', async () => {
    let threw = 0;
    for (const input of corpus) {
      const theirs = await classicDecode(input);
      const ours = await v2Decode(input);
      assert.deepEqual(ours, theirs, JSON.stringify(input));
      if (theirs.threw) threw++;
    }
    assert.ok(threw >= 8 && threw < corpus.length - 8, `the corpus holds both kinds (${threw} throw)`);
  });

  test('the cases of the brief, with their values written out', async () => {
    const a = dataURLToBlob('data:text/plain;charset=utf-8,a%2Cb,c');
    assert.equal(a.type, 'text/plain');
    assert.equal((await bytesOf(a)).toString('latin1'), 'a,b,c', 'the data is everything after the first comma');
    const noSemi = dataURLToBlob('data:text/plain,xyz');
    assert.equal(noSemi.type, 'application/octet-stream', 'a header without ";" has the default type');
    assert.equal(dataURLToBlob('data:;base64,').size, 0);
    assert.equal((await bytesOf(dataURLToBlob('data:text/plain,héllo'))).toString('hex'), '68c3a96c6c6f');
    assert.equal((await bytesOf(dataURLToBlob('data:,a%20b'))).toString('latin1'), 'a b');
    assert.equal(dataURLToBlob('data:image/png;base64,iVBORw0KGgo=').type, 'image/png');
    assert.ok(dataURLToBlob('data:,x') instanceof Blob);
  });

  test('no comma, a bad escape, bad base64 and the non-strings 5, null, {} throw in both', async () => {
    for (const input of ['no comma', 'data:text/plain,%zz', 'data:;base64,@@@', 5, null, {}, undefined, true, ['a,b'], 12.5]) {
      const theirs = await classicDecode(input);
      assert.equal(theirs.threw, true, `classic throws for ${typeof input}`);
      assert.throws(() => dataURLToBlob(input), `v2 throws for ${typeof input}`);
    }
  });

  test('every inline dataURL of every fixture decodes the same as classic, or both throw', async () => {
    let n = 0;
    let threw = 0;
    for (const { file, item } of inlineItems) {
      const urls = [];
      if (item.iconDataURL) urls.push(item.iconDataURL);
      if (Array.isArray(item.attachments)) for (const a of item.attachments) if (isObj(a) && a.dataURL) urls.push(a.dataURL);
      for (const url of urls) {
        const theirs = await classicDecode(url);
        const ours = await v2Decode(url);
        assert.deepEqual(ours, theirs, `${file} ${item.id}`);
        n++;
        if (theirs.threw) threw++;
      }
    }
    assert.ok(n > 15, `the fixtures hold inline files (${n}, ${threw} unreadable)`);
  });
});

/** Classic's plan for one item: the loop of `moveInlineFiles` (js/utils.js), re-stated; name and type as classic computes them. */
function classicPlan(item) {
  classic.sandbox.__text = JSON.stringify(item);
  return classic.plain(classic.run(`(() => {
    const task = JSON.parse(__text);
    const plan = [];
    try {
      if (inlineIconOf(task)) {
        const blob = dataURLToBlob(task.iconDataURL);
        plan.push({ icon: true, name: task.iconName || 'icon', type: task.iconType || blob.type });
      }
      for (const a of (Array.isArray(task.attachments) ? task.attachments : [])) {
        if (!isInlineAttachment(a)) continue;
        const blob = dataURLToBlob(a.dataURL);
        plan.push({ icon: false, dataURL: a.dataURL, name: a.name || 'file', type: a.type || blob.type });
      }
    } catch (e) { return { unreadable: true }; }
    return { plan };
  })()`));
}

const D = {
  icon: 'data:image/png;base64,iVBORw0KGgo=',
  hi: 'data:text/plain;base64,aGk=',
  yo: 'data:text/plain;base64,eW8=',
  other: 'data:text/plain;base64,b3RoZXI=',
  bad: 'data:text/plain;base64,@@@@',
};

describe('planItem', () => {
  test('on every inline item of every fixture: classic\'s name and type wherever its operand is a string, and the slots in order', async () => {
    let items = 0;
    let unreadable = 0;
    let entries = 0;
    for (const { file, item } of inlineItems) {
      const theirs = classicPlan(item);
      const ours = planItem(item);
      assert.equal(ours.ok, !theirs.unreadable, `${file} ${item.id}`);
      items++;
      if (!ours.ok) {
        unreadable++;
        assert.deepEqual(ours, { ok: false, cause: 'unreadable' });
        continue;
      }
      assert.equal(ours.plan.length, theirs.plan.length, `${file} ${item.id}: the same number of files`);
      // the stored operands, in the order the plan takes them: the icon's, then each inline attachment's
      const operands = [];
      if (item.iconDataURL && !item.iconId) operands.push([item.iconName, item.iconType]);
      if (Array.isArray(item.attachments)) for (const a of item.attachments) if (isObj(a) && a.dataURL && !a.id) operands.push([a.name, a.type]);
      assert.equal(operands.length, ours.plan.length);
      ours.plan.forEach((p, i) => {
        const c = theirs.plan[i];
        assert.equal(p.slot, c.icon ? 'icon' : 'attachment', `${file} ${item.id} #${i}`);
        if (operands[i].every((v) => v === undefined || typeof v === 'string')) {
          assert.equal(p.name, c.name, `${file} ${item.id} #${i} name`);
          assert.equal(p.type, c.type, `${file} ${item.id} #${i} type`);
        }
        assert.ok(p.blob instanceof Blob);
        assert.equal(typeof p.dataURL, 'string');
        entries++;
      });
    }
    assert.ok(items > 8 && entries > 15, `the fixtures hold inline items (${items} items, ${entries} files, ${unreadable} unreadable)`);
  });

  test('a written-out item: icon first, then each inline attachment in order; stored references and id + dataURL entries are skipped', async () => {
    const item = {
      id: 't_a', iconDataURL: D.icon, iconName: 'pic.png', iconType: 'image/x-custom',
      attachments: [{ dataURL: D.hi, name: 'a.txt', type: 'text/x-a' }, { id: 'f_ref', name: 'r', type: 't' }, { id: 'f_both', dataURL: D.yo, name: 'b' }, null, { dataURL: D.yo }],
    };
    const result = planItem(item);
    assert.equal(result.ok, true);
    assert.deepEqual(result.plan.map(({ slot, dataURL, name, type }) => ({ slot, dataURL, name, type })), [
      { slot: 'icon', dataURL: D.icon, name: 'pic.png', type: 'image/x-custom' },
      { slot: 'attachment', dataURL: D.hi, name: 'a.txt', type: 'text/x-a' },
      { slot: 'attachment', dataURL: D.yo, name: 'file', type: 'text/plain' },
    ]);
    assert.equal((await bytesOf(result.plan[1].blob)).toString(), 'hi');
    assert.equal((await bytesOf(result.plan[0].blob)).toString('hex'), '89504e470d0a1a0a');
  });

  test('the icon: no inline icon when iconId is set (R8), the fallbacks are "icon" and the blob\'s type', () => {
    assert.deepEqual(planItem({ id: 't_a', iconId: 'f_x', iconDataURL: D.icon, attachments: [] }), { ok: true, plan: [] });
    const r = planItem({ id: 't_a', iconDataURL: D.icon });
    assert.equal(r.plan[0].name, 'icon');
    assert.equal(r.plan[0].type, 'image/png');
    const r2 = planItem({ id: 't_a', iconDataURL: D.icon, iconName: '', iconType: '' });
    assert.equal(r2.plan[0].name, 'icon');
    assert.equal(r2.plan[0].type, 'image/png');
    const r3 = planItem({ attachments: [{ dataURL: D.hi, name: '', type: '' }] });
    assert.equal(r3.plan[0].name, 'file');
    assert.equal(r3.plan[0].type, 'text/plain');
  });

  test('Decided divergence: a truthy non-string name or type gives the fallback (classic keeps the number)', () => {
    const item = { id: 't_a', iconDataURL: D.icon, iconName: 5, iconType: 7, attachments: [{ dataURL: D.hi, name: 9, type: {} }] };
    const ours = planItem(item);
    assert.equal(ours.plan[0].name, 'icon');
    assert.equal(ours.plan[0].type, 'image/png');
    assert.equal(ours.plan[1].name, 'file');
    assert.equal(ours.plan[1].type, 'text/plain');
    const theirs = classicPlan(item);
    assert.equal(theirs.plan[0].name, 5, 'classic keeps the number: the two differ only here');
    assert.equal(theirs.plan[1].name, 9);
  });

  test('a decode failure ends the plan at once: ok false and nothing after it is decoded', () => {
    const item = {
      id: 't_a', iconDataURL: D.icon,
      attachments: [{ dataURL: D.hi }, { dataURL: D.bad }, { dataURL: D.yo }, { dataURL: D.other }],
    };
    const real = globalThis.atob;
    let calls = 0;
    globalThis.atob = (text) => { calls++; return real(text); };
    try {
      assert.deepEqual(planItem(item), { ok: false, cause: 'unreadable' });
    } finally {
      globalThis.atob = real;
    }
    assert.equal(calls, 3, 'the icon, the first attachment and the bad one: the two after it are never decoded');
    // a truthy non-string dataURL is inline data that can't be decoded (its `.indexOf` fails, as in classic): unreadable, not a throw
    for (const dataURL of [5, {}, [], true, 'no comma']) {
      assert.deepEqual(planItem({ attachments: [{ dataURL }] }), { ok: false, cause: 'unreadable' }, String(typeof dataURL));
    }
    assert.deepEqual(planItem({ iconDataURL: 'no comma' }), { ok: false, cause: 'unreadable' });
  });

  test('an item with nothing inline has an empty plan; a non-object is a TypeError naming planItem, never a value', () => {
    assert.deepEqual(planItem({ id: 't_a', title: 't', attachments: [{ id: 'f_a' }] }), { ok: true, plan: [] });
    for (const bad of [null, undefined, 5, 'SECRET-text', [], true]) {
      assert.throws(() => planItem(bad), (e) => e instanceof TypeError && /planItem/.test(e.message) && !/SECRET/.test(e.message));
    }
  });
});

// ---------- casPatch ----------

const ref = (id, name = 'n', type = 'text/plain') => ({ id, name, type });
const jobOf = ({ icon = null, attachments = [] } = {}) => ({ icon, attachments });
const att = (dataURL, id, name = 'n', type = 'text/plain') => ({ dataURL, ref: ref(id, name, type) });

describe('casPatch', () => {
  test('the icon only: iconId set, the three legacy keys removed, nothing else changed, the argument untouched', () => {
    const cur = { id: 't_a', title: 'x', iconDataURL: D.icon, iconName: 'p.png', iconType: 'image/png', attachments: [], updatedAt: 5 };
    const before = JSON.stringify(cur);
    const out = casPatch(cur, jobOf({ icon: { dataURL: D.icon, id: 'f_i1' } }));
    assert.deepEqual(out, { id: 't_a', title: 'x', attachments: [], updatedAt: 5, iconId: 'f_i1' });
    assert.deepEqual(Object.keys(out), ['id', 'title', 'attachments', 'updatedAt', 'iconId']);
    assert.equal(JSON.stringify(cur), before);
    assert.notEqual(out, cur);
  });

  test('two attachments with the same bytes: both replaced, in order, and the other entries stay as the same objects', () => {
    const other = { dataURL: D.other, name: 'keep' };
    const cur = { id: 't_a', attachments: [{ dataURL: D.hi, name: 'one' }, other, { dataURL: D.hi, name: 'two' }] };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1', 'one'), att(D.hi, 'f_a2', 'two')] }));
    assert.deepEqual(out.attachments, [ref('f_a1', 'one'), other, ref('f_a2', 'two')]);
    assert.equal(out.attachments[1], other);
  });

  test('an entry another tab changed stays: only the entries that still hold the dataURL the move read are replaced', () => {
    const changed = { dataURL: D.other, name: 'edited elsewhere' };
    const cur = { id: 't_a', attachments: [{ dataURL: D.hi, name: 'one' }, changed] };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1'), att(D.yo, 'f_a2')] }));
    assert.deepEqual(out.attachments, [ref('f_a1'), changed]);
    assert.equal(out.attachments[1], changed);
    // the job entry that matched nothing is not used (the store reports its id as `unused`)
    assert.equal(JSON.stringify(out).includes('f_a2'), false);
  });

  test('an attachment entry with the same bytes is replaced by the first queue entry that holds them, whatever its own name', () => {
    const cur = { id: 't_a', attachments: [{ dataURL: D.yo, name: 'zzz' }, { dataURL: D.hi, name: 'aaa' }] };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_h'), att(D.yo, 'f_y')] }));
    assert.deepEqual(out.attachments, [ref('f_y'), ref('f_h')], 'compared by dataURL, not by position or name');
  });

  test('an entry inserted before the job\'s entries (another tab added it) stays inline and untouched', () => {
    const added = { dataURL: D.other, name: 'new' };
    const cur = { id: 't_a', attachments: [added, { dataURL: D.hi, name: 'a' }, { dataURL: D.yo, name: 'b' }] };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1', 'a'), att(D.yo, 'f_a2', 'b')] }));
    assert.equal(out.attachments.length, 3);
    assert.equal(out.attachments[0], added);
    assert.deepEqual(out.attachments.slice(1), [ref('f_a1', 'a'), ref('f_a2', 'b')]);
  });

  test('an iconId set meanwhile wins (R8): no icon patch, and the leftover inline keys stay as they are', () => {
    const cur = { id: 't_a', iconId: 'f_set', iconDataURL: D.icon, iconName: 'n', attachments: [{ dataURL: D.hi }] };
    assert.equal(casPatch(cur, jobOf({ icon: { dataURL: D.icon, id: 'f_i1' } })), null, 'icon only: nothing to patch');
    const out = casPatch(cur, jobOf({ icon: { dataURL: D.icon, id: 'f_i1' }, attachments: [att(D.hi, 'f_a1')] }));
    assert.equal(out.iconId, 'f_set');
    assert.equal(out.iconDataURL, D.icon);
    assert.equal(out.iconName, 'n');
    assert.deepEqual(out.attachments, [ref('f_a1')]);
  });

  test('an icon whose dataURL changed meanwhile is not patched either', () => {
    const cur = { id: 't_a', iconDataURL: D.other };
    assert.equal(casPatch(cur, jobOf({ icon: { dataURL: D.icon, id: 'f_i1' } })), null);
  });

  test('icon and attachments together; a partial match patches what it can', () => {
    const cur = { id: 't_a', iconDataURL: D.icon, iconName: 'n', iconType: 't', attachments: [{ dataURL: D.hi }, { dataURL: D.other }] };
    const out = casPatch(cur, jobOf({ icon: { dataURL: D.icon, id: 'f_i1' }, attachments: [att(D.hi, 'f_a1'), att(D.yo, 'f_a2')] }));
    assert.deepEqual(plain(out), { id: 't_a', attachments: [ref('f_a1'), { dataURL: D.other }], iconId: 'f_i1' });
  });

  test('nothing matched gives null; so does an item whose attachments is not an array (when only attachments were moved)', () => {
    assert.equal(casPatch({ id: 't_a', attachments: [{ dataURL: D.other }] }, jobOf({ attachments: [att(D.hi, 'f_a1')] })), null);
    assert.equal(casPatch({ id: 't_a', attachments: [] }, jobOf({ attachments: [att(D.hi, 'f_a1')] })), null);
    for (const attachments of [undefined, null, 'x', 5, { 0: { dataURL: D.hi } }]) {
      const cur = { id: 't_a', ...(attachments === undefined ? {} : { attachments }) };
      assert.equal(casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1')] })), null, String(typeof attachments));
    }
    // the icon still patches when attachments is not an array
    const out = casPatch({ id: 't_a', iconDataURL: D.icon, attachments: 'x' }, jobOf({ icon: { dataURL: D.icon, id: 'f_i1' }, attachments: [att(D.hi, 'f_a1')] }));
    assert.deepEqual(out, { id: 't_a', attachments: 'x', iconId: 'f_i1' });
  });

  test('an entry with an id and a dataURL is a stored reference: never matched, never moved', () => {
    const both = { id: 'f_both', dataURL: D.hi, name: 'both', type: 'text/plain' };
    const cur = { id: 't_a', attachments: [both, { dataURL: D.hi, name: 'inline' }] };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1', 'inline')] }));
    assert.deepEqual(out.attachments, [both, ref('f_a1', 'inline')]);
    assert.equal(out.attachments[0], both);
    assert.equal(casPatch({ id: 't_a', attachments: [both] }, jobOf({ attachments: [att(D.hi, 'f_a1')] })), null);
  });

  test('the other entries come out normalized as classic writes them: a reference as { id, name, type }, an empty entry dropped, a non-object kept', () => {
    const cur = {
      id: 't_a',
      attachments: [{ id: 'f_r', name: 'r', type: 't', extra: 1 }, null, { dataURL: D.hi, name: 'x' }, {}, 7, { id: 'f_nt' }],
    };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1', 'x')] }));
    assert.deepEqual(out.attachments, [{ id: 'f_r', name: 'r', type: 't' }, null, ref('f_a1', 'x'), 7, { id: 'f_nt' }]);
    assert.equal(Object.hasOwn(out.attachments[4], 'name'), false, 'a member that is absent stays absent');
  });

  test('it stamps nothing: updatedAt and completedAt are as read, and not added', () => {
    const cur = { id: 't_a', completedAt: 9, updatedAt: 8, attachments: [{ dataURL: D.hi }] };
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1')] }));
    assert.equal(out.updatedAt, 8);
    assert.equal(out.completedAt, 9);
    const bare = casPatch({ id: 't_a', attachments: [{ dataURL: D.hi }] }, jobOf({ attachments: [att(D.hi, 'f_a1')] }));
    assert.deepEqual(Object.keys(bare), ['id', 'attachments']);
  });

  test('an item with no string id gets none from casPatch (it is pure and draws no random id)', () => {
    for (const id of [undefined, 5, null]) {
      const cur = { ...(id === undefined ? {} : { id }), title: 't', attachments: [{ dataURL: D.hi }] };
      const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1')] }));
      assert.equal(out.id, id, String(id));
      assert.equal(Object.hasOwn(out, 'id'), id !== undefined);
    }
  });

  test('unknown fields and unknown values are kept byte for byte, in order; reserved keys are dropped (v2 parses without them)', () => {
    const cur = parseJSON('{"id":"t_a","future":{"x":[1,2]},"title":5,"__proto__":{"p":1},"attachments":[{"dataURL":"' + D.hi + '","__proto__":{"q":1}}],"z":null}');
    const out = casPatch(cur, jobOf({ attachments: [att(D.hi, 'f_a1')] }));
    assert.equal(JSON.stringify(out), JSON.stringify({ id: 't_a', future: { x: [1, 2] }, title: 5, attachments: [ref('f_a1')], z: null }));
  });

  test('a job with the store\'s extra member (item) is accepted and ignored', () => {
    const job = { item: { id: 't_a' }, icon: null, attachments: [att(D.hi, 'f_a1')] };
    assert.deepEqual(casPatch({ id: 't_a', attachments: [{ dataURL: D.hi }] }, job).attachments, [ref('f_a1')]);
  });

  test('job checks: every malformed job is a TypeError naming casPatch, never a value', () => {
    const cur = { id: 't_a', attachments: [{ dataURL: D.hi }] };
    const S = 'SECRET-value';
    const good = att(D.hi, 'f_a1');
    const bad = [
      null, undefined, 5, S, [], true,
      {}, { icon: null }, { attachments: [good] }, { icon: undefined, attachments: [good] },
      { icon: S, attachments: [good] }, { icon: 5, attachments: [good] }, { icon: [], attachments: [good] },
      { icon: { dataURL: 5, id: 'f_i' }, attachments: [] }, { icon: { dataURL: D.icon }, attachments: [] },
      { icon: { dataURL: D.icon, id: 'i_1' }, attachments: [] }, { icon: { dataURL: D.icon, id: S }, attachments: [] },
      { icon: { dataURL: D.icon, id: 'F_UPPER' }, attachments: [] }, { icon: { dataURL: D.icon, id: 5 }, attachments: [] },
      { icon: null, attachments: S }, { icon: null, attachments: {} }, { icon: null, attachments: null },
      { icon: null, attachments: [S] }, { icon: null, attachments: [null] }, { icon: null, attachments: [{ dataURL: D.hi }] },
      { icon: null, attachments: [{ ref: ref('f_a1') }] }, { icon: null, attachments: [{ dataURL: 5, ref: ref('f_a1') }] },
      { icon: null, attachments: [{ dataURL: D.hi, ref: S }] }, { icon: null, attachments: [{ dataURL: D.hi, ref: ref(S) }] },
      { icon: null, attachments: [{ dataURL: D.hi, ref: { id: 'f_a1', name: 5, type: 't' } }] },
      { icon: null, attachments: [{ dataURL: D.hi, ref: { id: 'f_a1', name: 'n' } }] },
      { icon: null, attachments: [{ dataURL: D.hi, ref: { id: 'f_a1', type: 't' } }] },
      { icon: null, attachments: [{ dataURL: D.hi, ref: { id: 'f_a1', name: 'n', type: null } }] },
      { icon: null, attachments: [] }, // no file at all
      { icon: { dataURL: D.icon, id: 'f_same' }, attachments: [att(D.hi, 'f_same')] }, // a file id twice
      { icon: null, attachments: [att(D.hi, 'f_dup'), att(D.yo, 'f_dup')] },
    ];
    for (const job of bad) {
      assert.throws(() => casPatch(cur, job), (e) => e instanceof TypeError && /casPatch/.test(e.message) && !e.message.includes(S), JSON.stringify(job));
      assert.throws(() => jobFileIds(job), (e) => e instanceof TypeError && /jobFileIds/.test(e.message) && !e.message.includes(S), `jobFileIds ${JSON.stringify(job)}`);
    }
    for (const badCur of [null, undefined, 5, S, [], true]) {
      assert.throws(() => casPatch(badCur, jobOf({ attachments: [good] })), (e) => e instanceof TypeError && /casPatch/.test(e.message) && !e.message.includes(S));
    }
  });

  test('jobFileIds: the icon\'s id first, then the attachments\' in order', () => {
    assert.deepEqual(jobFileIds(jobOf({ icon: { dataURL: D.icon, id: 'f_i' }, attachments: [att(D.hi, 'f_a'), att(D.yo, 'f_b')] })), ['f_i', 'f_a', 'f_b']);
    assert.deepEqual(jobFileIds(jobOf({ attachments: [att(D.hi, 'f_a')] })), ['f_a']);
    assert.deepEqual(jobFileIds(jobOf({ icon: { dataURL: D.icon, id: 'f_i' } })), ['f_i']);
  });
});

// ---------- parity: what casPatch gives against what classic's move writes ----------

/**
 * The patch that `moveInlineFiles` builds for one job and applies with `patchTaskItem(cur, patch, { remove })`, re-stated
 * from js/utils.js (`apply`, per job). `cur` is the freshly read item and `read` the item as the move read it (`job.task`).
 */
function classicMove(cur, job, read = cur) {
  classic.sandbox.__text = JSON.stringify({ cur, job, read });
  return classic.plain(classic.run(`(() => {
    const { cur, job: jv, read } = JSON.parse(__text);
    const job = { task: read, icon: jv.icon ? jv.icon.id : undefined, attachments: jv.attachments };
    const patch = {};
    let remove;
    if (job.icon !== undefined && inlineIconOf(cur) && cur.iconDataURL === job.task.iconDataURL) {
      patch.iconId = job.icon;
      remove = ['iconDataURL', 'iconName', 'iconType'];
    }
    if (job.attachments.length && Array.isArray(cur.attachments)) {
      const queue = job.attachments.slice();
      let matched = 0;
      const next = cur.attachments.flatMap(a => {
        if (!isInlineAttachment(a)) return [a];
        const k = queue.findIndex(x => x.dataURL === a.dataURL);
        if (k < 0) return [a];
        const [m] = queue.splice(k, 1);
        matched++;
        return [m.ref];
      });
      if (matched) patch.attachments = next;
    }
    if (!Object.keys(patch).length) return null;
    return patchTaskItem(cur, patch, { remove });
  })()`));
}

/** A job of written-out ids for an item's plan, as the move builds it. */
function jobFromPlan(plan, tag) {
  let n = 0;
  const job = { icon: null, attachments: [] };
  for (const p of plan) {
    const id = `f_${tag}${n++}`;
    if (p.slot === 'icon') job.icon = { dataURL: p.dataURL, id };
    else job.attachments.push({ dataURL: p.dataURL, ref: { id, name: p.name, type: p.type } });
  }
  return job;
}

describe('casPatch against classic\'s move', () => {
  test('on every inline item of every fixture that plans, plus an id-less inline item: the same item as JSON (the id of an id-less item aside)', () => {
    const idless = { title: 'no id', iconDataURL: D.icon, iconName: 'p.png', attachments: [{ dataURL: D.hi, name: 'h' }, { id: 'f_ref', name: 'r', type: 't' }, { dataURL: D.hi, name: 'h2' }] };
    const corpus = [...inlineItems.map(({ file, item }) => ({ label: `${file} ${item.id}`, item })), { label: 'id-less', item: idless }];
    let compared = 0;
    for (const { label, item } of corpus) {
      const planned = planItem(item);
      if (!planned.ok) continue;
      const job = jobFromPlan(planned.plan, 'mv');
      if (!job.icon && job.attachments.length === 0) continue;
      const theirs = classicMove(item, job);
      const ours = casPatch(item, job);
      assert.ok(ours !== null && theirs !== null, label);
      const o = plain(ours);
      const t = plain(theirs);
      if (typeof item.id !== 'string') {
        assert.equal(typeof t.id, 'string', 'classic gives the id-less item a fresh id (appended last)');
        assert.equal(Object.hasOwn(o, 'id'), false, 'casPatch gives none');
        assert.equal(Object.keys(t).at(-1), 'id');
        delete t.id;
      }
      assert.equal(JSON.stringify(o), JSON.stringify(t), label);
      compared++;
    }
    assert.ok(compared > 8, `the corpus compares ${compared} items`);
  });

  test('losing and partial matches agree with classic: a changed or added entry, an iconId set meanwhile', () => {
    const base = { id: 't_a', iconDataURL: D.icon, iconName: 'n', attachments: [{ dataURL: D.hi, name: 'a' }, { dataURL: D.yo, name: 'b' }, { dataURL: D.hi, name: 'c' }] };
    const job = jobFromPlan(planItem(base).plan, 'lm');
    const variants = {
      same: base,
      'an entry changed': { ...base, attachments: [base.attachments[0], { dataURL: D.other, name: 'b' }, base.attachments[2]] },
      'an entry added first': { ...base, attachments: [{ dataURL: D.other, name: 'new' }, ...base.attachments] },
      'an entry removed': { ...base, attachments: [base.attachments[1], base.attachments[2]] },
      'iconId set': { ...base, iconId: 'f_set' },
      'icon changed': { ...base, iconDataURL: D.other },
      'moved already': { id: 't_a', iconId: 'f_m0', attachments: [ref('f_m1'), ref('f_m2'), ref('f_m3')] },
      'attachments gone': { id: 't_a', iconDataURL: D.icon },
      'attachments not an array': { id: 't_a', attachments: 'x' },
    };
    for (const [name, cur] of Object.entries(variants)) {
      const theirs = classicMove(cur, job, base);
      const ours = casPatch(cur, job);
      assert.equal(ours === null, theirs === null, name);
      if (ours !== null) assert.equal(JSON.stringify(plain(ours)), JSON.stringify(theirs), name);
    }
  });
});
