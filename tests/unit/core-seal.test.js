// tests/unit/core-seal.test.js (v1.2.1, brief item 6): sealOf and fnv1a32 of src/core/adapters.js, against the frozen vectors
// (tests/fixtures/seal-vectors.json, read, never copied) and against tests/helpers/seal.js (which tests/unit/store.test.js pins to classic).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { fnv1a32, sealOf } from '../../src/core/adapters.js';
import { sealOf as helperSealOf } from '../helpers/seal.js';

const vectors = JSON.parse(fs.readFileSync(new URL('../fixtures/seal-vectors.json', import.meta.url), 'utf8')).vectors;

// A small seeded generator (mulberry32), so the 10,000 strings are the same on every run.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomString(next) {
  const length = Math.floor(next() * 301);
  let out = '';
  for (let i = 0; i < length; i++) {
    const kind = next();
    if (kind < 0.4) out += String.fromCharCode(32 + Math.floor(next() * 95));
    else if (kind < 0.6) out += String.fromCharCode(0xa0 + Math.floor(next() * 0x300));
    else if (kind < 0.8) out += String.fromCodePoint(0x10000 + Math.floor(next() * 0xfffff));
    else if (kind < 0.9) out += String.fromCharCode(0xd800 + Math.floor(next() * 0x800)); // a lone surrogate, high or low
    else out += String.fromCharCode(Math.floor(next() * 0x10000));
  }
  return out;
}

describe('sealOf (frozen, roadmap section 4.1)', () => {
  test('it gives every vector of the frozen file', () => {
    assert.ok(vectors.length >= 6);
    for (const v of vectors) assert.equal(sealOf(v.input), v.seal, JSON.stringify(v.input));
  });

  test('it equals the test helper on 10,000 seeded strings (ASCII, accents, surrogate pairs, lone surrogates; lengths 0 to 300)', () => {
    const next = rng(20261214);
    for (let i = 0; i < 10000; i++) {
      const text = randomString(next);
      assert.equal(sealOf(text), helperSealOf(text), `string ${i}`);
    }
  });

  test('it is always <length>:<8 lowercase hex digits>, whatever the hash (low hashes keep their leading zeros)', () => {
    const next = rng(7);
    let sawLeadingZero = false;
    for (let i = 0; i < 20000; i++) {
      const text = randomString(next);
      const seal = sealOf(text);
      assert.match(seal, /^\d+:[0-9a-f]{8}$/);
      assert.equal(Number(seal.split(':')[0]), text.length);
      if (seal.split(':')[1].startsWith('0')) sawLeadingZero = true;
    }
    assert.ok(sawLeadingZero, 'the sample held no hash that starts with a zero digit');
  });

  test('the length is the UTF-16 length: a surrogate pair counts 2', () => {
    assert.equal(sealOf('😀').split(':')[0], '2');
  });

  test('a non-string throws a TypeError (the seal of "null" is never written for a null)', () => {
    for (const v of [null, undefined, 0, 1, true, {}, [], ['a'], { toString: () => 'x' }, Symbol('s')]) {
      assert.throws(() => sealOf(v), (e) => e instanceof TypeError && /sealOf/.test(e.message));
      assert.throws(() => fnv1a32(v), (e) => e instanceof TypeError && /fnv1a32/.test(e.message));
    }
  });

  test('fnv1a32 is the unsigned 32-bit hash', () => {
    assert.equal(fnv1a32(''), 0x811c9dc5);
    assert.equal(fnv1a32('a'), 0xe40c292c);
  });
});
