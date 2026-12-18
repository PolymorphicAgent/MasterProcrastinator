// tests/unit/core-particles.test.js (v1.3.4, item 1): the particle values per field (`particlesOf`), the pure change
// (`nextParticles`) and the patch of a change (`particlesPatch`) of src/core/schema.js. Classic's keys seed each field that
// `mp.settings.particles` doesn't hold with a valid type; the first change writes every field the page shows.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import {
  PARTICLE_LIMITS, PARTICLE_SEED_KEYS, nextParticles, particlesOf, particlesPatch, patchSettings, seedSettings, settingsView,
} from '../../src/core/schema.js';

const RAWS = (particles, particlesCount, particlesMax) => ({ particles, particlesCount, particlesMax });
const ABSENT = RAWS(null, null, null);
const SHAPES = [null, '', '0', '0012', '5000', '20000', '-1', '12.5', 'abc', '1000000', '2000000'];
const shown = (v) => ({ on: v.on, count: v.count, max: v.max });

describe('the constants', () => {
  test('PARTICLE_LIMITS and PARTICLE_SEED_KEYS are frozen and say what the brief says', () => {
    assert.deepEqual(PARTICLE_LIMITS, { cap: 1000000, count: 5000, max: 10000 });
    assert.deepEqual(PARTICLE_SEED_KEYS, { particles: 'hw.particles', particlesCount: 'hw.particlesCount', particlesMax: 'hw.particlesMax' });
    assert.ok(Object.isFrozen(PARTICLE_LIMITS) && Object.isFrozen(PARTICLE_SEED_KEYS));
  });
});

describe('particlesOf', () => {
  test('nothing stored and nothing in classic: on, 5,000 of 10,000, none stored', () => {
    const v = particlesOf({}, ABSENT);
    assert.deepEqual(shown(v), { on: true, count: 5000, max: 10000 });
    assert.deepEqual({ ...v.stored }, { on: false, count: false, max: false });
    assert.ok(Object.isFrozen(v) && Object.isFrozen(v.stored));
  });

  test('classic\'s hw.particles: only the string \'0\' is off; every other shape is on', () => {
    for (const raw of SHAPES) assert.equal(particlesOf({}, RAWS(raw, null, null)).on, raw !== '0', JSON.stringify(raw));
    assert.equal(particlesOf({}, RAWS(0, null, null)).on, true, 'a non-string is absent');
  });

  test('classic\'s hw.particlesCount and hw.particlesMax, each shape', () => {
    const table = [
      // [count raw, max raw, count, max]
      [null, null, 5000, 10000], ['', '', 5000, 10000], ['0', null, 0, 10000], ['0012', null, 12, 10000], ['5000', null, 5000, 10000],
      ['20000', null, 20000, 20000], ['-1', null, 5000, 10000], ['12.5', null, 5000, 10000], ['abc', null, 5000, 10000],
      ['1000000', null, 1000000, 1000000], ['2000000', null, 1000000, 1000000],
      [null, '8000', 5000, 8000], ['9000', '8000', 8000, 8000], [null, '0', 0, 0], ['5000', '2000000', 5000, 1000000],
      [null, '12.5', 5000, 10000], ['20000', '-1', 20000, 20000],
    ];
    for (const [c, m, count, max] of table) {
      const v = particlesOf({}, RAWS(null, c, m));
      assert.deepEqual([v.count, v.max], [count, max], JSON.stringify([c, m]));
    }
  });

  test('a stored field wins, per field: on, count and max each independently', () => {
    const raws = RAWS('0', '7000', '8000');
    assert.deepEqual(shown(particlesOf({ particles: { on: true } }, raws)), { on: true, count: 7000, max: 8000 });
    assert.deepEqual(shown(particlesOf({ particles: { count: 1234 } }, raws)), { on: false, count: 1234, max: 8000 });
    assert.deepEqual(shown(particlesOf({ particles: { max: 3000 } }, raws)), { on: false, count: 3000, max: 3000 });
    assert.deepEqual(shown(particlesOf({ particles: { on: false, count: 10, max: 20 } }, RAWS(null, '1', '2'))), { on: false, count: 10, max: 20 });
    const v = particlesOf({ particles: { count: 1234, future: 1 } }, RAWS('0', '7000', null));
    assert.deepEqual(shown(v), { on: false, count: 1234, max: 10000 });
    assert.deepEqual({ ...v.stored }, { on: false, count: true, max: false });
  });

  test('a mp.settings that holds only other fields seeds all three (the v1.3.3 settings with lastLightTheme)', () => {
    const v = particlesOf({ lastLightTheme: 'soft-light', lastDarkTheme: 'midnight' }, RAWS(null, '7000', '8000'));
    assert.deepEqual(shown(v), { on: true, count: 7000, max: 8000 });
    assert.deepEqual({ ...v.stored }, { on: false, count: false, max: false });
  });

  test('a wrong-typed stored field is seeded; a non-object particles is no particles', () => {
    const raws = RAWS('0', '7000', '8000');
    for (const bad of ['yes', 1, null, [], {}]) {
      assert.equal(particlesOf({ particles: { on: bad } }, raws).on, false, `on ${JSON.stringify(bad)}`);
      assert.equal(particlesOf({ particles: { on: bad } }, raws).stored.on, false);
    }
    for (const bad of ['5', 1.5, null, NaN, Infinity, 2 ** 60, {}]) {
      const v = particlesOf({ particles: { count: bad, max: bad } }, raws);
      assert.deepEqual([v.count, v.max, v.stored.count, v.stored.max], [7000, 8000, false, false], `count ${String(bad)}`);
    }
    for (const bad of [5, 'x', null, [1], true]) assert.deepEqual(shown(particlesOf({ particles: bad }, raws)), { on: false, count: 7000, max: 8000 });
  });

  test('stored integers are clamped into 0..1,000,000 and the count to the max; a stored max of 0 is shown as it is', () => {
    assert.deepEqual(shown(particlesOf({ particles: { count: 5000000, max: 5000000 } }, ABSENT)), { on: true, count: 1000000, max: 1000000 });
    assert.deepEqual(shown(particlesOf({ particles: { count: -5, max: -9 } }, ABSENT)), { on: true, count: 0, max: 0 });
    assert.deepEqual(shown(particlesOf({ particles: { count: 8000 } }, RAWS(null, null, '5000'))), { on: true, count: 5000, max: 5000 });
    assert.deepEqual(shown(particlesOf({ particles: { count: 20000 } }, ABSENT)), { on: true, count: 20000, max: 20000 });
    assert.deepEqual(shown(particlesOf({ particles: { max: 0 } }, ABSENT)), { on: true, count: 0, max: 0 });
    assert.deepEqual(shown(particlesOf({}, RAWS(null, null, '0'))), { on: true, count: 0, max: 0 });
  });

  test('an own `particles` only: a prototype chain or a __proto__ key is no stored field', () => {
    const inherited = Object.create({ particles: { on: false, count: 1, max: 2 } });
    assert.deepEqual(shown(particlesOf(inherited, ABSENT)), { on: true, count: 5000, max: 10000 });
    const p = Object.create({ count: 77 });
    assert.equal(particlesOf({ particles: p }, ABSENT).count, 5000);
    const parsed = JSON.parse('{"particles":{"__proto__":{"count":9},"count":4}}');
    assert.equal(particlesOf(parsed, ABSENT).count, 4);
  });

  test('a classic raw that is not a string is absent; classic raws come from own members only', () => {
    assert.deepEqual(shown(particlesOf({}, { particles: 0, particlesCount: 20000, particlesMax: {} })), { on: true, count: 5000, max: 10000 });
    assert.deepEqual(shown(particlesOf({}, Object.create({ particlesCount: '20000' }))), { on: true, count: 5000, max: 10000 });
    assert.deepEqual(shown(particlesOf({}, {})), { on: true, count: 5000, max: 10000 });
  });

  test('argument errors name the function and the argument, never a value', () => {
    for (const bad of [null, undefined, 'x', 5, [], () => 1]) {
      assert.throws(() => particlesOf(bad, ABSENT), (e) => e instanceof TypeError && /particlesOf/.test(e.message) && /raw/.test(e.message));
      assert.throws(() => particlesOf({}, bad), (e) => e instanceof TypeError && /particlesOf/.test(e.message) && /classicRaws/.test(e.message));
    }
    assert.throws(() => particlesOf({ particles: { count: 1 } }, 'SECRET-TEXT'), (e) => !e.message.includes('SECRET-TEXT'));
  });

  test('identity: with every classic raw absent it equals settingsView(raw).particles over every mp.settings case of v2-perm-settings.json', () => {
    const data = JSON.parse(fs.readFileSync(new URL('../fixtures/v2-perm-settings.json', import.meta.url), 'utf8'));
    const cases = data.cases.filter((c) => c.key === 'mp.settings');
    assert.ok(cases.length >= 80, `the table's settings cases (${cases.length})`);
    cases.push({ name: 'empty', value: {} }, { name: 'huge', value: { particles: { count: 9e9, max: 9e9, on: 'x' } } }, { name: 'count-only', value: { particles: { count: 30000 } } });
    for (const c of cases) {
      const view = settingsView(c.value).particles;
      assert.deepEqual(shown(particlesOf(c.value, ABSENT)), { on: view.on, count: view.count, max: view.max }, c.name);
    }
  });

  test('identity: with no particles in raw it equals seedSettings(raws).particles over the cross product of the classic shapes', () => {
    let n = 0;
    for (const a of SHAPES) {
      for (const b of SHAPES) {
        for (const c of SHAPES) {
          const seed = seedSettings({ sort: null, particles: a, particlesCount: b, particlesMax: c }).particles;
          assert.deepEqual(shown(particlesOf({ view: 'list' }, RAWS(a, b, c))), { on: seed.on, count: seed.count, max: seed.max }, JSON.stringify([a, b, c]));
          n++;
        }
      }
    }
    assert.equal(n, SHAPES.length ** 3);
  });
});

describe('nextParticles', () => {
  const base = { on: true, count: 5000, max: 10000 };

  test('on, count, max and reset', () => {
    assert.deepEqual(nextParticles(base, { on: false }), { on: false, count: 5000, max: 10000 });
    assert.deepEqual(nextParticles(base, { count: 2500 }), { on: true, count: 2500, max: 10000 });
    assert.deepEqual(nextParticles(base, { count: 0 }), { on: true, count: 0, max: 10000 });
    assert.deepEqual(nextParticles(base, { max: 3000 }), { on: true, count: 3000, max: 3000 });
    assert.deepEqual(nextParticles(base, { max: 20000 }), { on: true, count: 5000, max: 20000 });
    assert.deepEqual(nextParticles({ on: true, count: 1234, max: 10000 }, { reset: true }), { on: true, count: 5000, max: 10000 });
  });

  test('count is clamped to Max; Reset gives the smaller of 5,000 and Max', () => {
    assert.deepEqual(nextParticles(base, { count: 1000000 }), { on: true, count: 10000, max: 10000 });
    assert.deepEqual(nextParticles({ on: true, count: 100, max: 3000 }, { reset: true }), { on: true, count: 3000, max: 3000 });
    assert.deepEqual(nextParticles({ on: true, count: 100, max: 0 }, { reset: true }), { on: true, count: 0, max: 0 });
  });

  test('Max 1 and 1,000,000 are accepted; 0 and 1,000,001 are not', () => {
    assert.deepEqual(nextParticles(base, { max: 1 }), { on: true, count: 1, max: 1 });
    assert.deepEqual(nextParticles(base, { max: 1000000 }), { on: true, count: 5000, max: 1000000 });
    assert.throws(() => nextParticles(base, { max: 0 }), TypeError);
    assert.throws(() => nextParticles(base, { max: 1000001 }), TypeError);
  });

  test('the result is frozen and the argument is not changed', () => {
    const v = { on: true, count: 5000, max: 10000 };
    const r = nextParticles(v, { max: 100 });
    assert.ok(Object.isFrozen(r));
    assert.deepEqual(v, { on: true, count: 5000, max: 10000 });
  });

  test('every bad change is a TypeError naming nextParticles and change, never the value', () => {
    const SECRET = 'SECRET-VALUE-77';
    const bads = [
      null, undefined, 'on', 5, [], {}, { on: 1 }, { on: SECRET }, { count: -1 }, { count: 1.5 }, { count: 1000001 }, { count: SECRET }, { count: NaN },
      { count: '5' }, { max: SECRET }, { max: 2.5 }, { max: -4 }, { max: NaN }, { reset: 1 }, { reset: false }, { reset: SECRET }, { on: true, count: 1 },
      { unknown: 1 }, { count: 2 ** 60 }, { count: Infinity },
    ];
    for (const bad of bads) {
      assert.throws(() => nextParticles(base, bad), (e) => e instanceof TypeError && /nextParticles/.test(e.message) && /change/.test(e.message) && !e.message.includes(SECRET), JSON.stringify(bad));
    }
    assert.throws(() => nextParticles(null, { on: true }), (e) => e instanceof TypeError && /nextParticles/.test(e.message));
  });
});

describe('particlesPatch', () => {
  const written = (raw, raws, change) => particlesPatch(raw, raws, change);

  test('the first change writes the snapshot of all three fields', () => {
    const out = written({}, RAWS('0', '7000', '8000'), { count: 4000 });
    assert.deepEqual(out, { particles: { on: false, count: 4000, max: 8000 } });
    assert.deepEqual(written({}, ABSENT, { on: false }), { particles: { on: false, count: 5000, max: 10000 } });
    assert.deepEqual(written({ view: 'calendar' }, RAWS(null, '7000', null), { max: 6000 }), { view: 'calendar', particles: { on: true, count: 6000, max: 6000 } });
  });

  test('once all three are stored, only the changed field is written (unknown fields kept)', () => {
    const raw = { particles: { on: true, count: 5000, max: 10000, future: { a: 1 } }, view: 'list', other: [1] };
    const out = written(raw, RAWS('0', '1', '2'), { count: 100 });
    assert.deepEqual(out, { particles: { on: true, count: 100, max: 10000, future: { a: 1 } }, view: 'list', other: [1] });
    assert.deepEqual(Object.keys(out.particles), ['on', 'count', 'max', 'future']);
    assert.deepEqual(written(raw, ABSENT, { on: false }).particles, { on: false, count: 5000, max: 10000, future: { a: 1 } });
  });

  test('null when nothing changes', () => {
    const raw = { particles: { on: true, count: 5000, max: 10000 } };
    assert.equal(particlesPatch(raw, ABSENT, { count: 5000 }), null);
    assert.equal(particlesPatch(raw, ABSENT, { on: true }), null);
    assert.equal(particlesPatch(raw, ABSENT, { max: 10000 }), null);
    assert.equal(particlesPatch(raw, ABSENT, { reset: true }), null);
    assert.equal(particlesPatch({}, ABSENT, { count: 5000 }), null, 'nothing stored, nothing changed: no snapshot either');
    assert.equal(particlesPatch({}, RAWS('0', '20000', null), { count: 20000 }), null);
    assert.equal(particlesPatch({ particles: { count: 100, max: 0 } }, ABSENT, { count: 50 }), null, 'Max 0 holds Amount at 0');
  });

  test('a stored field that differs from what is shown is written too (8,000 of Max 5,000)', () => {
    const raw = { particles: { count: 8000 } };
    const raws = RAWS(null, null, '5000');
    assert.deepEqual(shown(particlesOf(raw, raws)), { on: true, count: 5000, max: 5000 });
    const first = particlesPatch(raw, raws, { on: false });
    assert.deepEqual(first.particles, { on: false, count: 5000, max: 5000 });
    // a later raise of Max can't bring 8,000 back
    const second = particlesPatch(first, raws, { max: 10000 });
    assert.deepEqual(second.particles, { on: false, count: 5000, max: 10000 });
    assert.deepEqual(shown(particlesOf(second, raws)), { on: false, count: 5000, max: 10000 });
    // out-of-range stored integers too
    const big = particlesPatch({ particles: { on: true, count: 5000000, max: 5000000 } }, ABSENT, { on: false });
    assert.deepEqual(big.particles, { on: false, count: 1000000, max: 1000000 });
  });

  test('a stored field equal to what is shown is not rewritten (its place and unknown neighbours stay)', () => {
    const raw = { particles: { future: 1, on: true, count: 5000, max: 10000 } };
    const out = particlesPatch(raw, ABSENT, { on: false });
    assert.deepEqual(Object.keys(out.particles), ['future', 'on', 'count', 'max']);
    assert.deepEqual(out.particles, { future: 1, on: false, count: 5000, max: 10000 });
  });

  test('the input is not changed and a __proto__ key never reaches a prototype (the copy rule)', () => {
    const raw = JSON.parse('{"__proto__x":1,"particles":{"on":true,"count":5000,"max":10000,"n":{"__proto__":{"p":1}}}}');
    Object.defineProperty(raw, '__proto__', { value: { kept: true }, enumerable: true, configurable: true, writable: true });
    const before = JSON.stringify(raw);
    const out = particlesPatch(raw, ABSENT, { count: 10 });
    assert.equal(JSON.stringify(raw), before);
    assert.equal(out.particles.count, 10);
    assert.equal(Object.getPrototypeOf(out), Object.prototype, 'no prototype was set');
    assert.equal(Object.hasOwn(out, '__proto__'), false, 'patchSettings\' copy rule leaves a reserved key out and never sets a prototype');
    assert.equal(out.kept, undefined);
    assert.equal(out.particles.n === raw.particles.n, true, 'unknown fields are carried as they were');
  });

  test('the result is what patchSettings makes of the fields, and a view is refused as raw', () => {
    const raw = { view: 'list' };
    assert.deepEqual(particlesPatch(raw, RAWS('0', null, null), { count: 7 }), patchSettings(raw, { particles: { on: false, count: 7, max: 10000 } }));
    assert.throws(() => particlesPatch(settingsView({}), ABSENT, { on: false }), (e) => e instanceof TypeError && /particlesPatch/.test(e.message));
    assert.throws(() => particlesPatch(null, ABSENT, { on: false }), (e) => e instanceof TypeError && /particlesPatch/.test(e.message));
  });

  test('a bad change is the TypeError of nextParticles, before anything is returned', () => {
    assert.throws(() => particlesPatch({}, ABSENT, { count: -1 }), (e) => e instanceof TypeError && /nextParticles/.test(e.message));
  });

  test('every field of the patch is valid for patchSettings, whatever the stored shapes', () => {
    const cases = [{}, { particles: { count: 2 ** 60 } }, { particles: { count: 5000000, on: 'x' } }, { particles: 'x' }, { particles: [] }];
    for (const raw of cases) for (const a of SHAPES) {
      const out = particlesPatch(raw, RAWS(a, a, a), { on: false });
      if (out === null) {
        assert.equal(particlesOf(raw, RAWS(a, a, a)).on, false, 'null only when it was already off');
        continue;
      }
      const view = settingsView(out).particles;
      assert.equal(view.on, false);
      assert.deepEqual(shown(particlesOf(out, ABSENT)), shown(view));
    }
  });
});
