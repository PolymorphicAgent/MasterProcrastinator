// tests/unit/fx-control.test.js (v1.3.4, item 5): src/fx/control.js. A fake `local` (a map that records its reads and refuses nothing,
// with a `set` that must never be called), a fake field and theme that record what they are told, and a fake store whose `mutateKey` runs the
// apply over the fake `local` the way the real one does in the lock (a `malformed` refusal over an unreadable key, a `noop` for null, a
// write otherwise), after an optional gate so a test can change storage between the call and the apply. Nothing here reads real storage.

import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import { KEYS, readVerdict } from '../../src/core/schema.js';
import { PARTICLES_NOT_SAVED, createParticleControl } from '../../src/fx/control.js';
import { createThemeEngine } from '../../src/theme/engine.js';
import { presetById } from '../../src/theme/presets.js';

const MIDNIGHT = presetById('midnight');
const CYBER = presetById('cyberpunk');

// ---------- fakes ----------

function fakeLocal(initial = {}) {
  const data = new Map(Object.entries(initial));
  const reads = [];
  const writes = [];
  let listener = null;
  const local = {
    get: (key) => {
      reads.push(key);
      if (local.throwOn === key) throw new Error('read failed');
      return data.has(key) ? data.get(key) : null;
    },
    set: (key) => { writes.push(key); throw new Error('the control must never write storage itself'); },
    remove: (key) => { writes.push(key); throw new Error('the control must never write storage itself'); },
    onChange: (fn) => { listener = fn; return () => { listener = null; }; },
    throwOn: null,
  };
  return { local, data, reads, writes, emit: (e) => listener?.(e) };
}

function fakeField(log = []) {
  const applied = [];
  const colored = [];
  const field = {
    available: true,
    apply: (v) => { applied.push({ ...v }); log.push('apply'); },
    colors: (p) => { colored.push(p); log.push('colors'); },
    state: () => Object.freeze({
      available: field.available, reason: field.available ? null : 'webgl', on: true, count: 0, running: field.available, frames: 3, points: 7, ripples: 0, hue: 220,
      textured: true, colors: { h: 220, s: 0.9, l: 0.1, opacity: 0.22 }, material: null,
    }),
  };
  return { field, applied, colored, log };
}

function fakeTheme(start = MIDNIGHT) {
  let cur = { theme: start, source: 'default' };
  const listeners = [];
  const theme = {
    current: () => cur,
    shown: () => cur.theme,
    onApply: (fn) => { listeners.push(fn); return () => {}; },
  };
  return { theme, apply: (t) => { cur = { theme: t, source: 'page' }; for (const fn of listeners) fn(cur, t); } };
}

/** The store's `mutateKey` over the fake local. `store.gate` (a promise) holds the next calls before their apply; `store.force` replaces the result. */
function fakeStore(world) {
  const store = {
    calls: [],
    gate: null,
    force: null,
    mutateKey: async (key, apply, opts) => {
      store.calls.push({ key, opts });
      const g = store.gate;
      if (g !== null) await g;
      if (store.force !== null) {
        const f = store.force;
        if (f instanceof Error) throw f;
        return typeof f === 'function' ? f() : f;
      }
      const raw = world.local.get(key);
      const verdict = readVerdict(key, raw);
      if (verdict.state === 'unreadable') return { status: 'refused', reason: 'malformed', ctx: {} };
      const out = apply(verdict.value, {});
      if (out === null || out === undefined) return { status: 'noop', ctx: {} };
      const next = JSON.stringify(out);
      if (next === raw) return { status: 'noop', ctx: {} };
      world.data.set(key, next);
      return { status: 'written', ctx: {} };
    },
  };
  return store;
}

function make(initial = {}, { connect = true, themeStart } = {}) {
  const world = fakeLocal(initial);
  const log = [];
  const f = fakeField(log);
  const t = fakeTheme(themeStart);
  const control = createParticleControl({ local: world.local, field: f.field, theme: t.theme });
  const store = fakeStore(world);
  if (connect) control.connect(store);
  return { world, f, t, control, store, log };
}

const settingsOf = (world) => JSON.parse(world.data.get(KEYS.settings));
const gate = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };

// ---------- argument checks ----------

describe('createParticleControl: arguments', () => {
  const ok = () => {
    const world = fakeLocal();
    return { local: world.local, field: fakeField().field, theme: fakeTheme().theme };
  };
  const bad = (fn, name, mutate) => {
    const o = ok();
    mutate(o);
    assert.throws(fn(o), (e) => e instanceof TypeError && e.message.startsWith('createParticleControl:') && e.message.includes(name));
  };
  const call = (o) => () => createParticleControl(o);

  test('a missing or non-object options, local, field or theme is a TypeError naming the argument', () => {
    assert.throws(() => createParticleControl(), (e) => e instanceof TypeError && /createParticleControl: options/.test(e.message));
    assert.throws(() => createParticleControl(null), TypeError);
    bad(call, 'local', (o) => { delete o.local; });
    bad(call, 'local', (o) => { o.local = { get: () => null }; });
    bad(call, 'local', (o) => { o.local = { onChange: () => {} }; });
    bad(call, 'field', (o) => { o.field = {}; });
    bad(call, 'field', (o) => { o.field = { apply: () => {}, colors: () => {} }; });
    bad(call, 'field', (o) => { o.field = null; });
    bad(call, 'theme', (o) => { o.theme = { shown: () => ({}) }; });
    bad(call, 'theme', (o) => { o.theme = { current: () => ({}), onApply: () => {} }; });
    bad(call, 'theme', (o) => { o.theme = { onApply: () => {} }; });
    bad(call, 'theme', (o) => { delete o.theme; });
  });

  test('the control is frozen with the five members', () => {
    const o = ok();
    const c = createParticleControl(o);
    assert.ok(Object.isFrozen(c));
    assert.deepEqual(Object.keys(c).sort(), ['change', 'connect', 'onChange', 'refresh', 'state']);
  });

  test('connect, onChange and change check their arguments, naming the function and no value', () => {
    const { control } = make({}, { connect: false });
    assert.throws(() => control.connect({}), (e) => e instanceof TypeError && /connect: store/.test(e.message));
    assert.throws(() => control.connect(null), TypeError);
    assert.throws(() => control.onChange('secret-value'), (e) => e instanceof TypeError && /onChange: fn/.test(e.message) && !/secret-value/.test(e.message));
    assert.throws(() => control.change({ on: true }, null), (e) => e instanceof TypeError && /change: options/.test(e.message));
    assert.throws(() => control.change({ on: true }, { save: 'yes' }), (e) => e instanceof TypeError && /options\.save/.test(e.message) && !/yes/.test(e.message));
  });

  test('a bad change is a TypeError at once, before anything changes (nothing applied, nothing asked of the store)', () => {
    const w = make();
    const before = w.f.applied.length;
    for (const bad of [{}, { on: 'yes' }, { count: -1 }, { count: 1.5 }, { count: 1000001 }, { max: 0 }, { reset: false }, { on: true, count: 1 }, null, 3]) {
      assert.throws(() => w.control.change(bad), (e) => e instanceof TypeError && /nextParticles/.test(e.message));
    }
    assert.equal(w.f.applied.length, before);
    assert.equal(w.store.calls.length, 0);
    assert.equal(w.control.state().source, 'stored');
  });
});

// ---------- reading ----------

describe('createParticleControl: the first read', () => {
  test("the first colors are the shown theme's, not the current one's (v1.6.1: the Force Dark fallback)", () => {
    const world = fakeLocal();
    const f = fakeField();
    const theme = { current: () => ({ theme: presetById('soft-light'), source: 'stored' }), shown: () => CYBER, onApply: () => () => {} };
    createParticleControl({ local: world.local, field: f.field, theme });
    assert.deepEqual(f.colored, [CYBER.particles]);
  });

  test('the colors reach the field before the first read, from the theme now active, and the values are applied once', () => {
    const w = make({}, { themeStart: CYBER });
    assert.deepEqual(w.log, ['colors', 'apply']);
    assert.deepEqual(w.f.colored, [CYBER.particles]);
    assert.deepEqual(w.f.applied, [{ on: true, count: 5000 }]);
    const s = w.control.state();
    assert.deepEqual([s.on, s.count, s.max, s.source], [true, 5000, 10000, 'stored']);
  });

  test("classic's keys seed each field that mp.settings does not store; a stored field wins", () => {
    const w = make({ 'hw.particles': '0', 'hw.particlesCount': '20000', 'hw.particlesMax': '30000' });
    assert.deepEqual([w.control.state().on, w.control.state().count, w.control.state().max], [false, 20000, 30000]);
    const w2 = make({ [KEYS.settings]: '{"particles":{"count":1234,"future":1}}', 'hw.particlesCount': '7000', 'hw.particles': '0' });
    assert.deepEqual([w2.control.state().on, w2.control.state().count, w2.control.state().max], [false, 1234, 10000]);
    const w3 = make({ [KEYS.settings]: '{"lastLightTheme":"soft-light"}', 'hw.particlesCount': '7000', 'hw.particlesMax': '8000' });
    assert.deepEqual([w3.control.state().count, w3.control.state().max], [7000, 8000]);
  });

  test('an unreadable mp.settings and a read that throws count as no stored fields; nothing is ever written', () => {
    const w = make({ [KEYS.settings]: '{', 'hw.particlesCount': '7000' });
    assert.equal(w.control.state().count, 7000);
    const world = fakeLocal({ 'hw.particlesCount': '7000' });
    world.local.throwOn = 'hw.particlesCount';
    const f = fakeField();
    const c = createParticleControl({ local: world.local, field: f.field, theme: fakeTheme().theme });
    assert.equal(c.state().count, 5000);
    world.local.throwOn = KEYS.settings; // mp.settings throws, the count key reads again: no stored fields, the seed
    c.refresh();
    assert.equal(c.state().count, 7000);
    assert.deepEqual(world.writes, []);
    assert.deepEqual(w.world.writes, []);
  });

  test('state() is a new frozen object with the values, the source and the field\'s part', () => {
    const w = make();
    const a = w.control.state();
    const b = w.control.state();
    assert.notEqual(a, b);
    assert.ok(Object.isFrozen(a));
    assert.deepEqual(Object.keys(a).sort(), [
      'available', 'colors', 'count', 'frames', 'hue', 'material', 'max', 'on', 'points', 'reason', 'ripples', 'running', 'source', 'textured',
    ]);
    assert.equal(a.points, 7);
    assert.equal(a.available, true);
  });

  test('a refresh reads storage again and writes nothing; it tells the listeners only when something shown changed', () => {
    const w = make();
    const seen = [];
    w.control.onChange((s) => seen.push([s.on, s.count, s.max, s.source]));
    w.control.refresh();
    assert.deepEqual(seen, []);
    w.world.data.set('hw.particlesCount', '900');
    w.control.refresh();
    assert.deepEqual(seen, [[true, 900, 10000, 'stored']]);
    assert.deepEqual(w.world.writes, []);
    assert.equal(w.store.calls.length, 0);
  });
});

// ---------- the theme ----------

describe('createParticleControl: the theme', () => {
  test("onApply passes the applied theme's particle colors to the field", () => {
    const w = make();
    w.t.apply(CYBER);
    assert.deepEqual(w.f.colored.at(-1), CYBER.particles);
    w.t.apply(MIDNIGHT);
    assert.deepEqual(w.f.colored.at(-1), MIDNIGHT.particles);
    assert.equal(w.f.colored.length, 3);
    assert.equal(w.store.calls.length, 0);
  });
});

describe('createParticleControl: a theme preview (v1.6.0)', () => {
  test("the field takes the colors of the theme on the page: the preview's while there is one, and the theme's own again after it", () => {
    const style = { setProperty: () => {}, removeProperty: () => {} };
    const meta = { content: '' };
    const engine = createThemeEngine({ documentElement: { dataset: {}, style }, querySelector: () => meta });
    const world = fakeLocal();
    engine.attach(world.local);
    const f = fakeField();
    createParticleControl({ local: world.local, field: f.field, theme: engine });
    const particles = { h: 12, s: 0.4, l: 0.6, opacity: 0.8 };
    engine.preview({ vars: {}, particles, shadow: null });
    assert.deepEqual({ ...f.colored.at(-1) }, particles);
    world.data.set(KEYS.activeTheme, 'cyberpunk');
    engine.refresh(); // another theme becomes current under the preview
    assert.deepEqual({ ...f.colored.at(-1) }, particles);
    engine.preview(null);
    assert.deepEqual({ ...f.colored.at(-1) }, { ...CYBER.particles });
  });
});

// ---------- changes and the store ----------

describe('createParticleControl: change', () => {
  test('a change is applied to the page at once, with source page, before the store has answered', async () => {
    const w = make();
    const g = gate();
    w.store.gate = g.p;
    const seen = [];
    w.control.onChange((s) => seen.push([s.on, s.count, s.source]));
    const p = w.control.change({ on: false });
    assert.deepEqual(w.f.applied.at(-1), { on: false, count: 5000 });
    assert.equal(w.control.state().source, 'page');
    assert.deepEqual(seen, [[false, 5000, 'page']]);
    assert.equal(w.world.data.has(KEYS.settings), false);
    g.release();
    assert.deepEqual(await p, { status: 'saved' });
  });

  test('written is saved, and the control then shows what storage holds (source stored); the write is the snapshot', async () => {
    const w = make();
    assert.deepEqual(await w.control.change({ on: false }), { status: 'saved' });
    assert.deepEqual(settingsOf(w.world), { particles: { on: false, count: 5000, max: 10000 } });
    assert.equal(w.control.state().source, 'stored');
    assert.equal(w.store.calls[0].key, KEYS.settings);
    assert.equal(w.store.calls[0].opts.name, 'particles');
  });

  test('a saved change that another tab changed in between is shown as storage has it (the refresh after the settle)', async () => {
    const w = make();
    w.store.force = () => {
      w.world.data.set(KEYS.settings, '{"particles":{"on":true,"count":4321,"max":10000}}');
      return { status: 'written', ctx: {} };
    };
    assert.deepEqual(await w.control.change({ count: 2500 }), { status: 'saved' });
    assert.equal(w.control.state().count, 4321);
    assert.equal(w.control.state().source, 'stored');
    assert.deepEqual(w.f.applied.at(-1), { on: true, count: 4321 });
  });

  test('noop is unchanged, and also refreshes', async () => {
    const w = make({ [KEYS.settings]: '{"particles":{"on":true,"count":5000,"max":10000}}' });
    const before = w.f.applied.length;
    assert.deepEqual(await w.control.change({ count: 5000 }), { status: 'unchanged' });
    assert.equal(w.control.state().source, 'stored');
    assert.ok(w.f.applied.length > before);
  });

  test('each refusal and failure is a failed result with its reason or cause, and the page keeps its values (source page, no refresh)', async () => {
    const cases = [
      [{ status: 'refused', reason: 'read-only', why: 'schema-newer', ctx: {} }, 'read-only'],
      [{ status: 'refused', reason: 'malformed', ctx: {} }, 'malformed'],
      [{ status: 'refused', reason: 'closed', ctx: {} }, 'closed'],
      [{ status: 'refused', reason: 'not-loaded', ctx: {} }, 'not-loaded'],
      [{ status: 'failed', cause: 'full', ctx: {} }, 'full'],
      [{ status: 'failed', cause: 'lock-wait', ctx: {} }, 'lock-wait'],
    ];
    for (const [force, cause] of cases) {
      const w = make();
      w.store.force = force;
      const reads = w.world.reads.length;
      assert.deepEqual(await w.control.change({ on: false }), { status: 'failed', cause }, cause);
      const s = w.control.state();
      assert.deepEqual([s.on, s.source], [false, 'page'], cause);
      assert.equal(w.world.reads.length, reads, `${cause}: no refresh`);
      assert.equal(w.world.data.has(KEYS.settings), false);
    }
  });

  test('a source-only change notifies: after a failed save, a refresh whose storage equals the page\'s values fires the listener once, source stored', async () => {
    const w = make();
    w.store.force = { status: 'failed', cause: 'full', ctx: {} };
    assert.deepEqual(await w.control.change({ on: false }), { status: 'failed', cause: 'full' });
    assert.deepEqual([w.control.state().on, w.control.state().source], [false, 'page']);
    // Storage now holds exactly what the page shows (another tab wrote it), so no value changes on the refresh.
    w.world.data.set(KEYS.settings, '{"particles":{"on":false,"count":5000,"max":10000}}');
    const seen = [];
    w.control.onChange((s) => seen.push([s.on, s.count, s.max, s.source]));
    w.control.refresh();
    assert.deepEqual(seen, [[false, 5000, 10000, 'stored']], 'one notification, for the source alone');
    assert.equal(w.control.state().source, 'stored');
    w.control.refresh();
    assert.equal(seen.length, 1, 'a refresh that changes nothing at all stays silent');
  });

  test('a rejection and an unexpected result are failed unexpected, never a rejection', async () => {
    for (const force of [new Error('boom'), { status: 'weird' }, 'x', 7, () => null, { status: 'failed' }, { status: 'refused' }]) {
      const w = make();
      w.store.force = force;
      assert.deepEqual(await w.control.change({ on: false }), { status: 'failed', cause: 'unexpected' });
      assert.equal(w.control.state().source, 'page');
    }
  });

  test('a malformed mp.settings through the store: refused malformed, the key stays as it was', async () => {
    const w = make({ [KEYS.settings]: '{' });
    assert.deepEqual(await w.control.change({ count: 100 }), { status: 'failed', cause: 'malformed' });
    assert.equal(w.world.data.get(KEYS.settings), '{');
    assert.equal(w.control.state().count, 100);
    assert.equal(w.control.state().source, 'page');
  });

  test('page-only: with no store connected, and with save false even when one is', async () => {
    const w = make({}, { connect: false });
    assert.deepEqual(await w.control.change({ count: 100 }), { status: 'page-only' });
    assert.equal(w.control.state().count, 100);
    assert.equal(w.control.state().source, 'page');
    const v = make();
    assert.deepEqual(await v.control.change({ count: 200 }, { save: false }), { status: 'page-only' });
    assert.equal(v.store.calls.length, 0);
    assert.equal(v.control.state().count, 200);
    assert.equal(v.world.data.has(KEYS.settings), false);
  });

  test('the classic raws are read inside the apply, in the store\'s step, not when change is called', async () => {
    const w = make({ 'hw.particlesCount': '7000' });
    const g = gate();
    w.store.gate = g.p;
    const p = w.control.change({ on: false });
    w.world.data.set('hw.particlesCount', '9000'); // changes between the call and the lock
    w.world.data.set('hw.particlesMax', '12000');
    g.release();
    assert.deepEqual(await p, { status: 'saved' });
    assert.deepEqual(settingsOf(w.world), { particles: { on: false, count: 9000, max: 12000 } });
  });

  test('several quick changes are one mutateKey each, each applying its change to the freshly read value', async () => {
    const w = make();
    const results = await Promise.all([w.control.change({ on: false }), w.control.change({ count: 1200 }), w.control.change({ max: 3000 })]);
    assert.deepEqual(results.map((r) => r.status), ['saved', 'saved', 'saved']);
    assert.equal(w.store.calls.length, 3);
    assert.deepEqual(settingsOf(w.world), { particles: { on: false, count: 1200, max: 3000 } });
    assert.deepEqual([w.control.state().on, w.control.state().count, w.control.state().max], [false, 1200, 3000]);
  });

  test('a write keeps unknown fields of mp.settings and of particles', async () => {
    const w = make({ [KEYS.settings]: '{"future":{"a":1},"particles":{"on":true,"count":10,"max":50,"x":2}}' });
    await w.control.change({ count: 20 });
    assert.deepEqual(settingsOf(w.world), { future: { a: 1 }, particles: { on: true, count: 20, max: 50, x: 2 } });
  });
});

// ---------- events ----------

describe('createParticleControl: events', () => {
  test('mp.settings, each of classic\'s three keys and a key-less event run a refresh; any other key does not', () => {
    for (const key of [KEYS.settings, 'hw.particles', 'hw.particlesCount', 'hw.particlesMax', null, undefined]) {
      const w = make();
      w.world.data.set('hw.particlesCount', '3333');
      const n = w.f.applied.length;
      w.world.emit({ key });
      assert.equal(w.f.applied.length, n + 1, String(key));
      assert.equal(w.control.state().count, 3333, String(key));
    }
    for (const key of ['hw.tasks', 'hw.sort', 'mp.tiles', KEYS.activeTheme, 'hw.particlesCountX', '']) {
      const w = make();
      w.world.data.set('hw.particlesCount', '3333');
      const reads = w.world.reads.length;
      w.world.emit({ key });
      assert.equal(w.world.reads.length, reads, `key ${JSON.stringify(key)} read nothing`);
      assert.equal(w.control.state().count, 5000);
    }
  });

  test('an event while a write is in flight is not applied then: the write\'s settle applies it', async () => {
    const w = make();
    const g = gate();
    w.store.gate = g.p;
    const p = w.control.change({ on: false });
    w.world.data.set('hw.particlesCount', '3333');
    const n = w.f.applied.length;
    w.world.emit({ key: 'hw.particlesCount' });
    assert.equal(w.f.applied.length, n, 'not applied during the write');
    assert.equal(w.control.state().count, 5000);
    g.release();
    await p;
    // the write snapshot the shown count (3333, read in the lock) so the page now shows storage
    assert.equal(w.control.state().count, 3333);
    assert.equal(w.control.state().source, 'stored');
  });

  test('a failed write with a stale mark refreshes; one with no stale mark keeps the page\'s values', async () => {
    const stale = make();
    const g = gate();
    stale.store.gate = g.p;
    stale.store.force = { status: 'failed', cause: 'full', ctx: {} };
    const p = stale.control.change({ on: false });
    stale.world.data.set('hw.particles', '1');
    stale.world.data.set('hw.particlesCount', '3333');
    stale.world.emit({ key: 'hw.particlesCount' });
    g.release();
    assert.deepEqual(await p, { status: 'failed', cause: 'full' });
    assert.deepEqual([stale.control.state().on, stale.control.state().count, stale.control.state().source], [true, 3333, 'stored']);
    // the mark ends with the settle: a later failed write, with no event meanwhile, keeps the page's values
    assert.deepEqual(await stale.control.change({ on: false }), { status: 'failed', cause: 'full' });
    assert.deepEqual([stale.control.state().on, stale.control.state().source], [false, 'page']);

    const plain = make();
    plain.store.force = { status: 'failed', cause: 'full', ctx: {} };
    await plain.control.change({ on: false });
    assert.deepEqual([plain.control.state().on, plain.control.state().source], [false, 'page']);
    // the stale mark does not outlive the settle: a later event is applied at once
    plain.world.data.set('hw.particlesCount', '444');
    plain.world.emit({ key: 'hw.particlesCount' });
    assert.equal(plain.control.state().count, 444);
  });

  test('with two writes in flight the refresh waits for the last settle', async () => {
    const w = make();
    const g = gate();
    w.store.gate = g.p;
    const a = w.control.change({ count: 100 });
    const b = w.control.change({ count: 200 });
    w.world.data.set('hw.particles', '0');
    w.world.emit({ key: 'hw.particles' });
    const n = w.f.applied.length;
    g.release();
    await a;
    await b;
    assert.ok(w.f.applied.length > n);
    assert.equal(w.control.state().source, 'stored');
    assert.deepEqual(settingsOf(w.world), { particles: { on: false, count: 200, max: 10000 } });
  });
});

// ---------- listeners ----------

describe('createParticleControl: onChange', () => {
  test('a listener hears each change of the values and gets state(); unsubscribe stops it', () => {
    const w = make();
    const seen = [];
    const off = w.control.onChange((s) => seen.push(s));
    w.control.change({ count: 100 }, { save: false });
    w.control.change({ count: 100 }, { save: false });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].count, 100);
    assert.ok(Object.isFrozen(seen[0]));
    off();
    w.control.change({ count: 200 }, { save: false });
    assert.equal(seen.length, 1);
  });

  test('a throwing listener is rethrown from a timer and the others still run', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const w = make();
      const seen = [];
      w.control.onChange(() => { throw new Error('listener failed'); });
      w.control.onChange((s) => seen.push(s.count));
      w.control.change({ count: 100 }, { save: false });
      assert.deepEqual(seen, [100]);
      assert.throws(() => mock.timers.tick(1), /listener failed/);
    } finally {
      mock.timers.reset();
    }
  });

  test('the availability is the field\'s and never changes: state() carries it, a refresh does not notify for it', () => {
    const w = make();
    w.f.field.available = false;
    assert.equal(w.control.state().available, false);
    assert.equal(w.control.state().reason, 'webgl');
    const seen = [];
    w.control.onChange((s) => seen.push(s));
    w.control.refresh();
    assert.deepEqual(seen, []);
  });
});

test('PARTICLES_NOT_SAVED is the brief\'s text', () => {
  assert.equal(PARTICLES_NOT_SAVED, "Couldn't save the particle settings, so they apply to this page only.");
});
