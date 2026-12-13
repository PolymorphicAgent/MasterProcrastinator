// Unit tests of the export from parts (v1.1.4, item 26, I3): `newExportHold(makeNonce)` in js/store.js, through loadStore (whose context has
// Node's Blob). `hold(dataURL)` takes a stored file's data URL into a Blob of its own and returns a sentinel; `parts(root)` stringifies the
// tree once and cuts the text at the sentinels' quoted tokens, so the parts make the same bytes as one JSON.stringify(root, null, 2) of the
// tree with the data URLs in place. The nonce is checked by a count (it occurs in the text exactly as often as toJSON was called), so a
// user's text that holds it makes a new try, and eight tries that all collide throw.
//
// No U+2028, U+2029 or lone surrogate is written as a literal in this file (the hidden-character scan): they are built with String.fromCharCode.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { loadStore } from '../helpers/store-vm.js';

const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const LONE = String.fromCharCode(0xd800);

/** A fresh hold from store.js, with the nonces that `nonces` gives (the last one repeats), and the count of Blobs made. */
function holdWith(nonces) {
  const made = { blobs: 0 };
  const RealBlob = globalThis.Blob;
  const CountingBlob = new Proxy(RealBlob, { construct(target, args) { made.blobs++; return Reflect.construct(target, args); } });
  const s = loadStore({ globals: { Blob: CountingBlob } });
  const asked = [];
  const list = Array.isArray(nonces) ? nonces : null;
  const makeNonce = list ? () => { const n = list[Math.min(asked.length, list.length - 1)]; asked.push(n); return n; } : undefined;
  const hold = s.run('newExportHold')(makeNonce);
  return { hold, made, asked, s };
}

/** The bytes of the parts as one Blob would hold them. */
async function bytesOf(parts) {
  return Buffer.from(await new Blob(Array.from(parts)).arrayBuffer());
}

/** One JSON.stringify of `tree`, as bytes (what a Blob of that one string holds). */
const oracle = (tree) => Buffer.from(new TextEncoder().encode(JSON.stringify(tree, null, 2)));

/**
 * A tree built twice from one spec: with the data URLs in place (the oracle's) and with the hold's sentinels in their place (the export's).
 * A spec leaf { url: '...' } is a held data URL; everything else is data.
 */
function materialize(spec, place) {
  if (spec && typeof spec === 'object' && !Array.isArray(spec) && Object.keys(spec).length === 1 && typeof spec.url === 'string') return place(spec.url);
  if (Array.isArray(spec)) return spec.map((x) => materialize(x, place));
  if (spec && typeof spec === 'object') {
    const out = {};
    for (const key of Object.keys(spec)) Object.defineProperty(out, key, { value: materialize(spec[key], place), writable: true, enumerable: true, configurable: true });
    return out;
  }
  return spec;
}

async function compare(spec, nonces) {
  const { hold, asked } = holdWith(nonces);
  const withSentinels = materialize(spec, (url) => hold.hold(url));
  const inPlace = materialize(spec, (url) => url);
  const parts = hold.parts(withSentinels);
  assert.deepEqual(await bytesOf(parts), oracle(inPlace));
  return { parts, asked };
}

describe('newExportHold', () => {
  test('with nothing held, parts is the single string of one stringify', () => {
    const { hold } = holdWith(['abc_']);
    const tree = { version: 1, tasks: [{ title: 'x', attachments: [] }] };
    assert.deepEqual(Array.from(hold.parts(tree)), [JSON.stringify(tree, null, 2)]);
  });

  test('hold of null, undefined and 5 returns them as they are and makes no Blob', () => {
    const { hold, made } = holdWith(['abc_']);
    assert.equal(hold.hold(null), null);
    assert.equal(hold.hold(undefined), undefined);
    assert.equal(hold.hold(5), 5);
    assert.equal(made.blobs, 0);
    assert.ok(hold.hold('data:text/plain;base64,AA==') !== null);
    assert.equal(made.blobs, 1);
  });

  test('each held data URL is its own Blob, made at hold time, and the file is more than one part', async () => {
    const { hold, made } = holdWith(['k_']);
    const a = hold.hold('data:text/plain;base64,QUFB');
    assert.equal(made.blobs, 1); // before the next file is read
    const b = hold.hold('data:text/plain;base64,QkJC');
    assert.equal(made.blobs, 2);
    const parts = Array.from(hold.parts({ tasks: [{ a }, { b }] }));
    assert.ok(parts.length > 1);
    assert.equal(parts.filter((p) => typeof p !== 'string').length, 2);
    assert.equal((await bytesOf(parts)).toString('utf8'), JSON.stringify({ tasks: [{ a: 'data:text/plain;base64,QUFB' }, { b: 'data:text/plain;base64,QkJC' }] }, null, 2));
    assert.ok(parts.every((p) => typeof p !== 'string' || p.length < 200)); // no part holds the data
  });

  test('the key order, nested objects, a __proto__ key and unknown fields come out as one stringify gives them', async () => {
    const proto = JSON.parse('{"__proto__":{"polluted":true},"z":1,"a":{"__proto__":"own"}}');
    const spec = {
      version: 1,
      exportedAt: '2026-12-12T10:00:00.000Z',
      tasks: [
        { z: 1, id: 't_1', title: 'one', icon: { url: 'data:image/png;base64,AAAA' }, extra: { nested: { deeper: [1, 2, { x: null }] } }, attachments: [{ name: 'a', dataURL: { url: 'data:text/plain;base64,QQ==' } }] },
        { id: 't_2', title: 'two', proto, attachments: [{ name: 'b', dataURL: { url: 'data:text/plain;base64,Qg==' } }, { name: 'c', dataURL: 'inline, never held' }] },
      ],
    };
    const { parts } = await compare(spec, ['n1_']);
    assert.ok(Array.from(parts).filter((p) => typeof p !== 'string').length === 3);
  });

  test('a nonce that the data holds makes it ask again: bare, quoted, after a backslash, after a control character, a token-shaped title', async () => {
    const nonce = 'qq_';
    const texts = [
      'bare ' + nonce + ' in a title',
      '"' + nonce + '7"', // a title that is exactly a quoted token
      nonce + '0', // a title that is exactly a token's inside
      '\\' + nonce + '1',
      '\\"' + nonce + '1\\"',
      String.fromCharCode(1) + nonce + '2',
      'tab\t' + nonce + '3',
      LS + nonce + PS,
      LONE + nonce,
    ];
    for (const text of texts) {
      const spec = { tasks: [{ title: text, [text]: 1, dataURL: { url: 'data:text/plain;base64,QUJD' }, more: [{ url: 'data:text/plain;base64,REVG' }] }] };
      const { asked } = await compare(spec, [nonce, nonce, 'fresh_']);
      assert.deepEqual(asked, [nonce, nonce, 'fresh_'], 'asked for new nonces until one is free: ' + JSON.stringify(text));
    }
  });

  test('data with no occurrence of the nonce needs one try', async () => {
    const { asked } = await compare({ a: { url: 'data:text/plain;base64,AA==' }, title: 'plain' }, ['zz_', 'yy_']);
    assert.deepEqual(asked, ['zz_']);
  });

  test('a lone surrogate, U+2028 and U+2029 in a held data URL and in the text come out as one stringify writes them', async () => {
    const spec = {
      title: LS + 'x' + PS + LONE,
      files: [{ url: 'data:text/plain,' + LS + PS + LONE + '"quote\\' + String.fromCharCode(10) + '"' }, { url: 'data:text/plain,"' }],
    };
    await compare(spec, ['p_']);
  });

  test('a generator that always collides throws after 8 tries', () => {
    const { hold, asked } = holdWith(['same_']);
    const tree = { title: 'same_', held: hold.hold('data:text/plain;base64,AA==') };
    assert.throws(() => hold.parts(tree), /could not be put together/);
    assert.equal(asked.length, 8);
  });

  test('the same sentinel twice in a tree is refused (an index is used once), not written twice', () => {
    const { hold } = holdWith(['dd_']);
    const s = hold.hold('data:text/plain;base64,AA==');
    assert.throws(() => hold.parts({ a: s, b: s }), /could not be put together/);
  });

  test('a held value that is not in the tree makes parts refuse (a hold left over from another attempt must not be reused)', () => {
    const { hold } = holdWith(['ee_']);
    hold.hold('data:text/plain;base64,AA==');
    assert.throws(() => hold.parts({ a: 'no sentinel in this tree, but one was held' }), /could not be put together/);
  });

  test('an icon held first and an attachment held second may come out in the other order in the text (a key that already exists keeps its place)', async () => {
    const { hold } = holdWith(['oo_']);
    const icon = hold.hold('data:image/png;base64,AAAA');
    const att = hold.hold('data:text/plain;base64,QQ==');
    const tree = { attachments: [{ dataURL: att }], iconDataURL: icon };
    const parts = hold.parts(tree);
    assert.equal((await bytesOf(parts)).toString('utf8'), JSON.stringify({ attachments: [{ dataURL: 'data:text/plain;base64,QQ==' }], iconDataURL: 'data:image/png;base64,AAAA' }, null, 2));
  });

  test('an empty nonce is never accepted', async () => {
    const { hold } = holdWith(['', 'ok_']);
    const parts = hold.parts({ a: hold.hold('data:text/plain;base64,AA==') });
    assert.equal((await bytesOf(parts)).toString('utf8'), JSON.stringify({ a: 'data:text/plain;base64,AA==' }, null, 2));
  });

  test('a seeded fuzz over random trees: the bytes equal one stringify of the same tree, with forced nonce collisions', async () => {
    let seed = 20261212;
    const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
    const pick = (list) => list[Math.floor(rand() * list.length)];
    const pieces = ['a', 'Z', ' ', '"', '\\', '\n', '\t', String.fromCharCode(0), String.fromCharCode(0x1f), LS, PS, LONE, 'é', '日本', 'fz_', 'fz_0', '"fz_1"', '{', '}', ','];
    const text = () => Array.from({ length: Math.floor(rand() * 8) }, () => pick(pieces)).join('');
    const keys = ['id', 'title', 'dataURL', 'x', '__proto__', 'a b', 'fz_', ''];
    let nodes = 0;
    function make(depth) {
      nodes++;
      const r = rand();
      if (depth > 3 || r < 0.3) return rand() < 0.35 ? { url: 'data:text/plain;base64,' + text() } : pick([text(), 5, null, true, 1.5]);
      if (r < 0.55) return Array.from({ length: Math.floor(rand() * 4) }, () => make(depth + 1));
      const o = {};
      for (let i = 0, n = Math.floor(rand() * 5); i < n; i++) {
        const key = pick(keys);
        // a key named __proto__ is data (defineProperty in materialize); the leaf { url } is a spec marker, so no object here has a lone "url" key
        Object.defineProperty(o, key === 'url' ? 'u' : key, { value: make(depth + 1), writable: true, enumerable: true, configurable: true });
      }
      return o;
    }
    let held = 0;
    for (let n = 0; n < 300; n++) {
      const spec = { version: 1, tasks: Array.from({ length: 1 + Math.floor(rand() * 4) }, () => make(0)) };
      const collisions = Math.floor(rand() * 3);
      const nonces = [...Array(collisions).fill('fz_'), 'safe' + n + '_'];
      const { parts } = await compare(spec, nonces);
      held += Array.from(parts).filter((p) => typeof p !== 'string').length;
    }
    assert.ok(nodes > 1000 && held > 100, 'the fuzz exercised held values: ' + held);
  });
});
